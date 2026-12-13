import { api } from "./api.js";
import { applyBillingState, isMarketLocked } from "./billing.js";
import { uploadRosterFiles } from "./rosterUpload.js";
import { resetChains } from "./chains.js";
import { autoEnableNotifications } from "./push.js";
import { passwordProblem } from "./passwords.js";
import { enhanceDatePicker } from "./datepicker.js";
import { createDropdown } from "./dropdown.js";
import { initSectionAccordions, makeCardAccordion } from "./accordion.js";
import { applyRouteMask } from "./inputMasks.js";
import {
  badge,
  clear,
  el,
  errorText,
  formatDate,
  formatDateTime,
  setFormError,
  toast,
  userChipLabel
} from "./ui.js";
import {
  addBiometric,
  biometricLabel,
  biometricPlatformAvailable,
  biometricsSupported,
  listBiometrics,
  removeBiometric,
  testBiometric
} from "./webauthn.js";
import {
  notifyRosterUploaded,
  replayRosterLesson,
  setRosterPresent
} from "./onboarding.js";

let initialized = false;
let loading = false;
let lastRosterData = null;
let calendarMonthKey = null;
let rosterDirty = false;
let rosterDirtyAt = 0;
let showDismissedCards = false;
let editingDuty = null;
let splitTarget = null;
let mergeTarget = null;
let mergeOther = null;
let pendingRosterScroll = false;
let pendingRosterScrollSince = 0;
let splitMode = false;
let creatingDuty = null;
let dutyEditCategoryDropdown = null;
let displayNameSaveTimer = 0;
let lastSavedDisplayName = null;
let displayNameSaving = false;
let staffNumberSaveTimer = 0;
let lastSavedStaffNumber = null;
let staffNumberSaving = false;
const dutyCardDropdowns = [];

const CATEGORY_OPTIONS = [
  { value: "flight", label: "Flight" },
  { value: "off", label: "Off" },
  { value: "training", label: "Training" },
  { value: "office", label: "Office" },
  { value: "sim", label: "SIM" },
  { value: "sby", label: "SBY" },
  { value: "rsv", label: "RSV" },
  { value: "avbl", label: "AVBL" },
  { value: "rest", label: "Rest / Blank" },
  { value: "other", label: "Other duty" },
  { value: "unknown", label: "Unknown" }
];

const DUTY_CARD_CATEGORIES = new Set(["flight", "sim", "unknown", "other"]);

const ROSTER_SHARE_ROLES = [
  { value: "partner", label: "Partner" },
  { value: "children", label: "Children" },
  { value: "friend", label: "Friend" },
  { value: "family", label: "Family" }
];
const ROSTER_SHARE_GENDER_ITEMS = [
  { value: "", label: "Prefer not to say" },
  { value: "male", label: "Dad / he" },
  { value: "female", label: "Mom / she" }
];
const ROSTER_SHARE_MAX = 5;
let shareContacts = [];
let shareSourceId = null;
let shareWidgetBuilt = false;
let shareSending = false;
let shareGender = "";
let shareGenderDropdown = null;
let shareDropdowns = [];

function displayDutyCards(duties = []) {
  return duties.filter((duty) => DUTY_CARD_CATEGORIES.has(duty.category || "unknown"));
}

function dutyCardRank(duty) {
  if (duty.category === "flight") return 0;
  if (duty.category === "sim") return 1;
  return 2;
}

function isUnidentifiedDuty(duty) {
  return duty.category === "unknown" || duty.category === "other" || !duty.category;
}

export function initRoster() {
  if (initialized) return;
  initialized = true;
  document.getElementById("refreshRoster").addEventListener("click", () => refreshRoster(true));
  document.getElementById("replayRosterExample")?.addEventListener("click", replayRosterLesson);
  document.getElementById("personalUploadForm").addEventListener("submit", uploadRoster);
  document.getElementById("changePasswordForm").addEventListener("submit", changePassword);
  document.getElementById("staffNumberForm").addEventListener("submit", saveStaffNumber);
  document.getElementById("profileStaffNumber")?.addEventListener("input", scheduleStaffNumberSave);
  document.getElementById("profileStaffNumber")?.addEventListener("blur", flushStaffNumberSave);
  document.getElementById("displayNameForm").addEventListener("submit", saveDisplayName);
  document.getElementById("profileDisplayName")?.addEventListener("input", scheduleDisplayNameSave);
  document.getElementById("profileDisplayName")?.addEventListener("blur", flushDisplayNameSave);
  document.getElementById("calendarPrev").addEventListener("click", () => shiftCalendar(-1));
  document.getElementById("calendarNext").addEventListener("click", () => shiftCalendar(1));
  initRosterShare();
  initSectionAccordions(
    "#view-roster > .upload-card, #view-roster > form.upload-card, #view-settings > .upload-card:not(#membershipCard), #view-settings > form.upload-card"
  );
  dutyEditCategoryDropdown = createDropdown({
    root: document.getElementById("dutyEditCategoryRoot"),
    items: CATEGORY_OPTIONS,
    value: "unknown",
    align: "center"
  });
  applyRouteMask(document.getElementById("dutyEditRoute"));
  document.getElementById("dutyEditForm").addEventListener("submit", saveDutyEditor);
  document.getElementById("closeDutyEdit").addEventListener("click", closeDutyEditor);
  document.getElementById("dutyEditToggleCard").addEventListener("click", toggleDutyCard);
  document.getElementById("dutyEditDelete").addEventListener("click", deleteDutyFromEditor);
  document.getElementById("dutyEditModal").addEventListener("click", (event) => {
    if (event.target.id === "dutyEditModal") closeDutyEditor();
  });
  document.getElementById("calendarSplitToggle").addEventListener("click", () => {
    splitMode = !splitMode;
    const toggle = document.getElementById("calendarSplitToggle");
    toggle.setAttribute("aria-pressed", splitMode ? "true" : "false");
    toggle.setAttribute(
      "aria-label",
      splitMode ? "Exit split mode" : "Split a trip between two days"
    );
    const label = document.getElementById("calendarSplitLabel");
    if (label) label.textContent = splitMode ? "Exit split mode" : "Split a trip";
    if (lastRosterData) renderCalendar(lastRosterData);
  });
  document.getElementById("dutySplitForm").addEventListener("submit", submitDutySplit);
  document.getElementById("closeDutySplit").addEventListener("click", closeDutySplit);
  document.getElementById("dutySplitModal").addEventListener("click", (event) => {
    if (event.target.id === "dutySplitModal") closeDutySplit();
  });
  document.getElementById("confirmDutyMerge").addEventListener("click", submitDutyMerge);
  document.getElementById("closeDutyMerge").addEventListener("click", closeDutyMerge);
  document.getElementById("dutyMergeModal").addEventListener("click", (event) => {
    if (event.target.id === "dutyMergeModal") closeDutyMerge();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!document.getElementById("dutyEditModal").hidden) closeDutyEditor();
    if (!document.getElementById("dutySplitModal").hidden) closeDutySplit();
    if (!document.getElementById("dutyMergeModal").hidden) closeDutyMerge();
  });
  document.getElementById("addBiometricButton").addEventListener("click", addBiometricCredential);
  document.getElementById("testBiometricButton").addEventListener("click", testBiometricCredential);
  loadBiometrics();
  const rosterList = document.getElementById("rosterList");
  const markDirty = () => {
    rosterDirty = true;
    rosterDirtyAt = Date.now();
  };
  rosterList.addEventListener("input", markDirty, true);
  rosterList.addEventListener("change", markDirty, true);
  const settingsView = document.getElementById("view-settings");
  settingsView.addEventListener("input", markDirty, true);
  settingsView.addEventListener("change", markDirty, true);
  api.get("/api/session").then((session) => {
    const node = document.getElementById("accountUsername");
    const staffNumber = session.account?.staffNumber || session.user?.staffNumber;
    if (node && session.user) {
      node.textContent = /^\d{6}$/.test(staffNumber || "") ? staffNumber : "Staff number required";
    }
    const nameInput = document.getElementById("profileDisplayName");
    if (nameInput && session.user && !nameInput.matches(":focus")) {
      const name = String(session.user.displayName || "").trim();
      nameInput.value = /^\d{6}$/.test(name) ? "" : name;
      lastSavedDisplayName = normalizeDisplayName(nameInput.value);
    }
  }).catch(() => {});
  refreshRoster();
}

async function loadBiometrics() {
  const list = document.getElementById("biometricList");
  const addButton = document.getElementById("addBiometricButton");
  const testButton = document.getElementById("testBiometricButton");
  const hint = document.getElementById("biometricHint");
  const errorNode = document.getElementById("biometricError");
  if (!list || !addButton) return;
  if (!biometricsSupported()) {
    addButton.disabled = true;
    if (testButton) testButton.disabled = true;
    hint.textContent = "This browser does not support biometric sign-in. Password sign-in stays available.";
    list.appendChild(el("p", { class: "fine-print", text: "Biometric sign-in is not available in this browser." }));
    return;
  }
  const label = biometricLabel();
  addButton.textContent = `Add ${label}`;
  hint.textContent = `Enter your staff number at sign-in, then use ${label}. Password sign-in stays available.`;
  void biometricPlatformAvailable()
    .then((available) => {
      if (available) return;
      addButton.disabled = true;
      if (testButton) testButton.disabled = true;
      hint.textContent =
        "Set up a screen lock, fingerprint, or face unlock on this device before adding biometric sign-in.";
    })
    .catch(() => {});
  try {
    const credentials = await listBiometrics();
    clear(list);
    clear(errorNode);
    if (testButton) testButton.disabled = credentials.length === 0;
    if (!credentials.length) {
      list.appendChild(el("p", { class: "fine-print", text: "No biometric sign-in saved yet." }));
      return;
    }
    for (const credential of credentials) {
      const label =
        credential.deviceType === "multiDevice" || credential.backedUp
          ? "Synced passkey"
          : "Device passkey";
      const remove = el("button", { class: "button danger small", type: "button" }, "Remove");
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        try {
          await removeBiometric(credential.id);
          toast("Biometric sign-in removed.");
          await loadBiometrics();
        } catch (error) {
          setFormError(errorNode, error);
          remove.disabled = false;
        }
      });
      list.appendChild(
        el(
          "div",
          { class: "account-item" },
          el(
            "div",
            { class: "account-meta" },
            el("strong", { text: label }),
            el("span", {
              class: "fine-print",
              text: `Added ${formatDateTime(credential.createdAt)}${
                credential.lastUsedAt ? ` · Last used ${formatDateTime(credential.lastUsedAt)}` : " · Not used yet"
              }${credential.discoverable ? "" : " · Use your staff number"}${
                credential.rpId ? ` · Saved for ${credential.rpId}` : ""
              }`
            })
          ),
          remove
        )
      );
    }
  } catch (error) {
    clear(list);
    if (testButton) testButton.disabled = true;
    list.appendChild(el("p", { class: "fine-print", text: errorText(error) }));
  }
}

async function testBiometricCredential() {
  const button = document.getElementById("testBiometricButton");
  const errorNode = document.getElementById("biometricError");
  if (!button) return;
  setFormError(errorNode, null);
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Waiting for biometrics…";
  try {
    await testBiometric();
    toast("Biometric sign-in works on this device.");
    await loadBiometrics();
  } catch (error) {
    setFormError(errorNode, error);
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

async function addBiometricCredential() {
  const button = document.getElementById("addBiometricButton");
  const errorNode = document.getElementById("biometricError");
  setFormError(errorNode, null);
  button.disabled = true;
  try {
    await addBiometric();
    toast("Biometric sign-in added. Enter your staff number at sign-in, then use it.");
    await loadBiometrics();
    pulseSuccess("biometricCard");
  } catch (error) {
    setFormError(errorNode, error);
  } finally {
    button.disabled = false;
  }
}

function pulseSuccess(id) {
  const node = document.getElementById(id);
  if (!node) return;
  node.classList.remove("is-success-pulse");
  void node.offsetWidth;
  node.classList.add("is-success-pulse");
  window.setTimeout(() => node.classList.remove("is-success-pulse"), 1400);
}

function renderAccount(account) {
  if (!account) return;
  const node = document.getElementById("referralInfo");
  clear(node);
  node.appendChild(
    el(
      "div",
      { class: "stack" },
      el(
        "div",
        { class: "action-row" },
        badge(account.verified ? "Verified referral" : "Referral not complete", account.verified ? "fit" : "possible")
      ),
      el("div", {}, el("strong", { text: "Staff number: " }), el("span", { text: account.staffNumber || "Not set" })),
      el("div", {}, el("strong", { text: "Referral ID: " }), el("span", { text: account.referralId || "Not set" })),
      el(
        "div",
        {},
        el("strong", { text: "Referrer staff number: " }),
        el("span", { text: account.referrerStaffNumber || "Not set" })
      ),
      el("p", {
        class: "fine-print",
        text: "Verified accounts see staff IDs in Market. You need a six-digit staff number, a referral ID, and a referrer staff number."
      })
    )
  );
  const input = document.getElementById("profileStaffNumber");
  if (input && !input.matches(":focus")) {
    input.value = account.staffNumber || "";
    lastSavedStaffNumber = normalizeStaffNumber(input.value);
  }
}

function normalizeStaffNumber(value) {
  return String(value || "").replace(/\D/g, "").slice(0, 6);
}

async function autosaveStaffNumber(value) {
  if (staffNumberSaving) return;
  if (!/^\d{6}$/.test(value)) return;
  const input = document.getElementById("profileStaffNumber");
  if (!input) return;
  if (normalizeStaffNumber(input.value) !== value) return;
  if (value === lastSavedStaffNumber) {
    setStaffNumberStatus(null);
    return;
  }
  const errorNode = document.getElementById("profileError");
  staffNumberSaving = true;
  setStaffNumberStatus("typing");
  try {
    const result = await api.put("/api/auth/profile", { staffNumber: value });
    lastSavedStaffNumber = normalizeStaffNumber(result.staffNumber || value);
    const accountNode = document.getElementById("accountUsername");
    if (accountNode && result.staffNumber) accountNode.textContent = result.staffNumber;
    setFormError(errorNode, null);
    rosterDirty = false;
    setStaffNumberStatus("saved");
    refreshRoster();
  } catch (error) {
    setStaffNumberStatus(null);
    setFormError(errorNode, error);
  } finally {
    staffNumberSaving = false;
  }
}

function scheduleStaffNumberSave() {
  const input = document.getElementById("profileStaffNumber");
  if (!input) return;
  window.clearTimeout(staffNumberSaveTimer);
  const value = normalizeStaffNumber(input.value);
  const valid = /^\d{6}$/.test(value);
  if (valid) {
    const errorNode = document.getElementById("profileError");
    setFormError(errorNode, null);
  }
  if (!valid || value === lastSavedStaffNumber) {
    setStaffNumberStatus(null);
    return;
  }
  setStaffNumberStatus("typing");
  staffNumberSaveTimer = window.setTimeout(() => autosaveStaffNumber(value), 300);
}

function flushStaffNumberSave() {
  window.clearTimeout(staffNumberSaveTimer);
  const input = document.getElementById("profileStaffNumber");
  if (!input) return;
  const value = normalizeStaffNumber(input.value);
  if (/^\d{6}$/.test(value) && value !== lastSavedStaffNumber) {
    autosaveStaffNumber(value);
  }
}

async function saveStaffNumber(event) {
  event.preventDefault();
  window.clearTimeout(staffNumberSaveTimer);
  const errorNode = document.getElementById("profileError");
  setFormError(errorNode, null);
  const input = document.getElementById("profileStaffNumber");
  const value = normalizeStaffNumber(input.value);
  if (!/^\d{6}$/.test(value)) {
    setStaffNumberStatus(null);
    if (errorNode) errorNode.textContent = "Enter a six-digit staff number.";
    return;
  }
  if (value === lastSavedStaffNumber) {
    setStaffNumberStatus("saved");
    return;
  }
  setStaffNumberStatus("typing");
  try {
    const result = await api.put("/api/auth/profile", { staffNumber: value });
    lastSavedStaffNumber = normalizeStaffNumber(result.staffNumber || value);
    const accountNode = document.getElementById("accountUsername");
    if (accountNode && result.staffNumber) accountNode.textContent = result.staffNumber;
    rosterDirty = false;
    setStaffNumberStatus("saved");
    toast("Staff number saved.");
    pulseSuccess("referralCard");
    refreshRoster();
  } catch (error) {
    setFormError(errorNode, error);
  }
}

function normalizeDisplayName(value) {
  return String(value || "").trim().replace(/\s+/g, " ");
}

function renderFieldStatus(status, state) {
  if (!status) return;
  if (state === "typing") {
    status.className = "field-status is-typing";
    status.innerHTML =
      '<span class="field-dots" aria-hidden="true"><span></span><span></span><span></span></span>';
    status.setAttribute("aria-label", "Saving");
  } else if (state === "saved") {
    status.className = "field-status is-saved";
    status.innerHTML =
      '<span class="field-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.3 4.3L19 7"/></svg></span>';
    status.setAttribute("aria-label", "Saved");
  } else {
    status.className = "field-status";
    status.innerHTML = "";
    status.removeAttribute("aria-label");
  }
}

function setDisplayNameStatus(state) {
  renderFieldStatus(document.getElementById("displayNameStatus"), state);
}

function setStaffNumberStatus(state) {
  renderFieldStatus(document.getElementById("staffNumberStatus"), state);
}

async function autosaveDisplayName(value) {
  if (displayNameSaving) return;
  const input = document.getElementById("profileDisplayName");
  if (!input) return;
  // The field changed again while we were waiting; a newer save is queued.
  if (normalizeDisplayName(input.value) !== value) return;
  if (value === lastSavedDisplayName) {
    setDisplayNameStatus(null);
    return;
  }
  const errorNode = document.getElementById("displayNameError");
  displayNameSaving = true;
  setDisplayNameStatus("typing");
  try {
    const result = await api.put("/api/auth/profile", { displayName: value });
    lastSavedDisplayName = normalizeDisplayName(result.displayName || value);
    setFormError(errorNode, null);
    const session = await api.get("/api/session");
    const chip = document.getElementById("userChip");
    if (chip) chip.textContent = userChipLabel(session.user, session.account);
    rosterDirty = false;
    setDisplayNameStatus("saved");
  } catch (error) {
    setDisplayNameStatus(null);
    setFormError(errorNode, error);
  } finally {
    displayNameSaving = false;
  }
}

function scheduleDisplayNameSave() {
  const input = document.getElementById("profileDisplayName");
  if (!input) return;
  window.clearTimeout(displayNameSaveTimer);
  const value = normalizeDisplayName(input.value);
  const errorNode = document.getElementById("displayNameError");
  if (value && value.length <= 80) setFormError(errorNode, null);
  if (!value || value.length > 80 || value === lastSavedDisplayName) {
    setDisplayNameStatus(null);
    return;
  }
  setDisplayNameStatus("typing");
  displayNameSaveTimer = window.setTimeout(() => autosaveDisplayName(value), 300);
}

function flushDisplayNameSave() {
  window.clearTimeout(displayNameSaveTimer);
  const input = document.getElementById("profileDisplayName");
  if (!input) return;
  const value = normalizeDisplayName(input.value);
  if (value && value.length <= 80 && value !== lastSavedDisplayName) {
    autosaveDisplayName(value);
  }
}

async function saveDisplayName(event) {
  event.preventDefault();
  window.clearTimeout(displayNameSaveTimer);
  const errorNode = document.getElementById("displayNameError");
  setFormError(errorNode, null);
  const input = document.getElementById("profileDisplayName");
  const button = event.currentTarget.querySelector("button[type='submit']");
  const value = input.value.trim().replace(/\s+/g, " ");
  if (!value) {
    errorNode.textContent = "Enter a name to save.";
    return;
  }
  if (value.length > 80) {
    errorNode.textContent = "Use 80 characters or fewer.";
    return;
  }
  if (value === lastSavedDisplayName) {
    setDisplayNameStatus("saved");
    return;
  }
  if (button) button.disabled = true;
  setDisplayNameStatus("typing");
  try {
    const result = await api.put("/api/auth/profile", { displayName: value });
    input.value = result.displayName || value;
    lastSavedDisplayName = normalizeDisplayName(input.value);
    const session = await api.get("/api/session");
    const chip = document.getElementById("userChip");
    if (chip) chip.textContent = userChipLabel(session.user, session.account);
    rosterDirty = false;
    toast("Name saved.");
    pulseSuccess("referralCard");
    setDisplayNameStatus("saved");
  } catch (error) {
    setDisplayNameStatus(null);
    setFormError(errorNode, error);
  } finally {
    if (button) button.disabled = false;
  }
}

async function changePassword(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const errorNode = document.getElementById("changePasswordError");
  setFormError(errorNode, null);
  const newPassword = document.getElementById("newPassword").value;
  const confirm = document.getElementById("newPasswordConfirm").value;
  if (newPassword !== confirm) {
    errorNode.textContent = "New passwords do not match.";
    return;
  }
  const problem = passwordProblem(newPassword);
  if (problem) {
    errorNode.textContent = problem;
    return;
  }
  const button = form.querySelector("button[type='submit']");
  button.disabled = true;
  try {
    await api.post("/api/auth/password", {
      currentPassword: document.getElementById("currentPassword").value,
      newPassword
    });
    form.reset();
    toast("Password updated. Other sessions were signed out.");
  } catch (error) {
    setFormError(errorNode, error);
  } finally {
    button.disabled = false;
  }
}

function isEditingRoster() {
  const active = document.activeElement;
  return Boolean(
    active &&
      active.closest &&
      active.closest("#view-roster, #view-settings") &&
      ["INPUT", "SELECT", "TEXTAREA"].includes(active.tagName)
  );
}

export async function refreshRoster(showToast = false) {
  if (loading) return;
  if (isEditingRoster()) return;
  if (rosterDirty && Date.now() - rosterDirtyAt < 120_000) return;
  loading = true;
  const container = document.getElementById("rosterList");
  try {
    const data = await api.get("/api/my-roster");
    renderAccount(data.account);
    renderRosters(data);
    if (showToast) toast("Private roster refreshed.");
  } catch (error) {
    clear(container);
    container.appendChild(el("div", { class: "empty-state", text: errorText(error) }));
  } finally {
    loading = false;
  }
}

async function uploadRoster(event) {
  event.preventDefault();
  const errorNode = document.getElementById("personalUploadError");
  setFormError(errorNode, null);
  const files = [...document.getElementById("personalImages").files];
  if (!files.length) {
    setFormError(errorNode, { code: "image_required" });
    return;
  }
  const button = event.currentTarget.querySelector("button[type='submit']");
  await uploadRosterFiles({
    files,
    button,
    onUploaded: async (result) => {
      resetChains();
      document.getElementById("personalUploadForm").reset();
      calendarMonthKey = null;
      pendingRosterScroll = true;
      pendingRosterScrollSince = Date.now();
      notifyRosterUploaded(result || {});
      await refreshRoster();
      const processed =
        result &&
        !result.failed &&
        !result.timedOut &&
        !result.calendarRejected &&
        !result.needsReview;
      if (processed) void autoEnableNotifications();
    },
    onError: (error) => setFormError(errorNode, error)
  });
}

function renderRosters(data) {
  lastRosterData = data;
  if (data?.billing) applyBillingState(data.billing);
  for (const dropdown of dutyCardDropdowns) dropdown?.destroy?.();
  dutyCardDropdowns.length = 0;
  renderCalendar(data);
  renderRosterShare(data);
  renderGenderPicker(data);
  setRosterPresent((data.rosters || []).some((roster) => !roster.calendarRejected));
  const container = document.getElementById("rosterList");
  clear(container);
  const rosters = (data.rosters || []).filter((roster) => !roster.imageHidden);
  if (!rosters.length) {
    container.appendChild(
      el(
        "div",
        { class: "empty-state" },
        el("strong", { text: "No private roster uploaded yet." }),
        el("p", { text: "Upload a screenshot, then check the days and pick the trips you'd swap." })
      )
    );
    return;
  }
  const currentRosters = rosters.filter((roster) => !roster.archived);
  const earlierRostersList = rosters.filter((roster) => roster.archived);
  for (const roster of currentRosters) container.appendChild(rosterCard(roster));
  if (earlierRostersList.length) {
    container.appendChild(earlierRosters(earlierRostersList));
  }
  initRosterCardAccordions(container);
  maybeScrollToDuties(currentRosters, container);
}

function maybeScrollToDuties(rosters, container) {
  if (!pendingRosterScroll) return;
  if (Date.now() - pendingRosterScrollSince > 180_000) {
    pendingRosterScroll = false;
    return;
  }
  const ready = rosters.find(
    (roster) =>
      !roster.archived &&
      !roster.calendarRejected &&
      (roster.duties || []).some((duty) => duty.startDate)
  );
  if (!ready) return;
  pendingRosterScroll = false;
  scrollToDutiesWhenReady(container);
}

function isVisibleNode(node) {
  if (!node || node.hidden) return false;
  const style = window.getComputedStyle(node);
  return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity || 1) > 0;
}

function overlayBlocking() {
  if (isVisibleNode(document.getElementById("busyOverlay"))) return true;
  for (const node of document.querySelectorAll(".modal-backdrop")) {
    if (isVisibleNode(node)) return true;
  }
  return false;
}

function scrollToDutiesWhenReady(container) {
  const started = Date.now();
  const attempt = () => {
    const calendarReady = Boolean(document.querySelector("#rosterCalendar .roster-calendar"));
    if (!overlayBlocking() && calendarReady) {
      const card = container.querySelector(".roster-card");
      const target = card?.querySelector(".duty-table") || card || container;
      requestAnimationFrame(() => target.scrollIntoView({ behavior: "smooth", block: "start" }));
      return;
    }
    if (Date.now() - started > 30_000) return;
    setTimeout(attempt, 180);
  };
  attempt();
}

function initRosterCardAccordions(container) {
  for (const card of container.querySelectorAll(".roster-card")) {
    const heading = card.querySelector(":scope > .roster-head");
    if (!heading) continue;
    makeCardAccordion(card, heading, {
      chevronTarget: heading.querySelector(".roster-head-actions") || heading,
      open: true,
      animate: false
    });
  }
}

function initRosterShare() {
  document.getElementById("rosterShareAdd")?.addEventListener("click", () => {
    if (shareContacts.length >= ROSTER_SHARE_MAX) return;
    shareContacts.push({ email: "", role: "family" });
    renderShareContacts();
  });
  document.getElementById("rosterShareSend")?.addEventListener("click", shareRoster);
}

function rosterShareTarget(data) {
  const rosters = (data?.rosters || []).filter(
    (roster) => !roster.archived && (roster.duties || []).some((duty) => duty.startDate)
  );
  if (calendarMonthKey) {
    const matching = rosters.find(
      (roster) =>
        (roster.rosterMonth ||
          ((roster.duties || []).find((duty) => duty.startDate)?.startDate || "").slice(0, 7)) ===
        calendarMonthKey
    );
    if (matching) return matching;
  }
  return rosters[0] || null;
}

function renderGenderPicker(data) {
  const root = document.querySelector("[data-roster-gender]");
  if (!root) return;
  const saved = data?.share?.gender || "";
  if (!shareGenderDropdown) {
    shareGender = saved;
    shareGenderDropdown = createDropdown({
      root,
      items: ROSTER_SHARE_GENDER_ITEMS,
      value: shareGender,
      align: "left",
      onChange: async (value) => {
        shareGender = value;
        try {
          await api.post("/api/my-roster/share-settings", { gender: value || null });
          toast("Email signature updated.");
        } catch (error) {
          toast(errorText(error), "error");
        }
      }
    });
  } else {
    shareGenderDropdown.setValue(saved);
    shareGender = saved;
  }
}

function renderRosterShare(data) {
  const card = document.getElementById("rosterShareCard");
  if (!card) return;
  const roster = rosterShareTarget(data);
  const canShare = Boolean(roster && (roster.duties || []).some((duty) => duty.startDate));
  card.hidden = !canShare;
  if (!canShare) return;
  shareSourceId = roster.sourceId;
  const month =
    roster.rosterMonth ||
    ((roster.duties || []).find((duty) => duty.startDate)?.startDate || "").slice(0, 7);
  const label = document.getElementById("rosterShareMonth");
  if (label) label.textContent = formatRosterMonth(month) || "";
  if (!shareWidgetBuilt) {
    shareWidgetBuilt = true;
    shareContacts = (data.share?.contacts || [])
      .filter((contact) => contact?.email)
      .slice(0, ROSTER_SHARE_MAX)
      .map((contact) => ({ email: contact.email, role: contact.role || "family" }));
    if (!shareContacts.length) shareContacts = [{ email: "", role: "family" }];
    renderShareContacts();
  }
  setShareLocked(isMarketLocked());
}

function renderShareContacts() {
  const box = document.getElementById("rosterShareContacts");
  if (!box) return;
  for (const dropdown of shareDropdowns) dropdown?.destroy?.();
  shareDropdowns = [];
  clear(box);
  shareContacts = shareContacts.slice(0, ROSTER_SHARE_MAX);
  shareContacts.forEach((contact, index) => {
    const email = el("input", {
      type: "text",
      value: contact.email || "",
      placeholder: "name@example.com",
      attrs: {
        "aria-label": "Recipient email",
        inputmode: "email",
        name: `roster-share-recipient-${index}`,
        autocomplete: "off",
        autocorrect: "off",
        autocapitalize: "none",
        spellcheck: "false"
      }
    });
    email.addEventListener("input", () => {
      shareContacts[index].email = email.value;
    });
    const roleRoot = el(
      "div",
      { class: "compact-dd roster-share-role" },
      el("button", {
        class: "market-compact-select compact-dd-trigger",
        type: "button",
        attrs: { "aria-label": "Relationship" }
      })
    );
    const roleDropdown = createDropdown({
      root: roleRoot,
      items: ROSTER_SHARE_ROLES,
      value: contact.role || "family",
      align: "right",
      onChange: (value) => {
        shareContacts[index].role = value;
      }
    });
    if (roleDropdown) shareDropdowns.push(roleDropdown);
    const remove = el("button", {
      class: "roster-share-remove",
      type: "button",
      attrs: { "aria-label": "Remove this person" }
    });
    remove.innerHTML =
      '<svg viewBox="0 0 448 512" aria-hidden="true"><path d="M135.2 17.7C140.6 6.8 151.7 0 163.8 0L284.2 0c12.1 0 23.2 6.8 28.6 17.7L320 32l96 0c17.7 0 32 14.3 32 32s-14.3 32-32 32L32 96C14.3 96 0 81.7 0 64S14.3 32 32 32l96 0 7.2-14.3zM32 128l384 0 0 320c0 35.3-28.7 64-64 64L96 512c-35.3 0-64-28.7-64-64l0-320zM96 192c-8.8 0-16 7.2-16 16l0 256c0 8.8 7.2 16 16 16s16-7.2 16-16l0-256c0-8.8-7.2-16-16-16zm80 0c-8.8 0-16 7.2-16 16l0 256c0 8.8 7.2 16 16 16s16-7.2 16-16l0-256c0-8.8-7.2-16-16-16zm96 0c-8.8 0-16 7.2-16 16l0 256c0 8.8 7.2 16 16 16s16-7.2 16-16l0-256c0-8.8-7.2-16-16-16zm96 0c-8.8 0-16 7.2-16 16l0 256c0 8.8 7.2 16 16 16s16-7.2 16-16l0-256c0-8.8-7.2-16-16-16z"/></svg>';
    remove.addEventListener("click", () => {
      shareContacts.splice(index, 1);
      renderShareContacts();
    });
    box.appendChild(
      el("div", { class: "roster-share-contact" }, email, roleRoot, remove)
    );
  });
  const count = document.getElementById("rosterShareCount");
  if (count) count.textContent = `${shareContacts.length} of ${ROSTER_SHARE_MAX}`;
  const add = document.getElementById("rosterShareAdd");
  if (add) {
    const atMax = shareContacts.length >= ROSTER_SHARE_MAX;
    add.hidden = atMax;
    add.disabled = atMax;
  }
  setShareLocked(isMarketLocked());
}

function setShareLocked(locked) {
  const note = document.getElementById("rosterShareLocked");
  if (note) note.hidden = !locked;
  const send = document.getElementById("rosterShareSend");
  if (send) {
    send.disabled = locked;
    send.textContent = locked ? "Membership required" : "Share roster by email";
  }
  const add = document.getElementById("rosterShareAdd");
  if (add && !add.hidden) add.disabled = locked;
  for (const node of document.querySelectorAll(
    "#rosterShareContacts input, #rosterShareContacts .compact-dd-trigger, #rosterShareContacts .roster-share-remove"
  )) {
    node.disabled = locked;
  }
}

async function shareRoster() {
  if (shareSending) return;
  const errorNode = document.getElementById("rosterShareError");
  const statusNode = document.getElementById("rosterShareStatus");
  const button = document.getElementById("rosterShareSend");
  setFormError(errorNode, null);
  if (statusNode) statusNode.textContent = "";
  if (isMarketLocked()) {
    errorNode.textContent =
      "Sharing your roster by email is part of membership. Reactivate to send it.";
    return;
  }
  const contacts = shareContacts
    .map((contact) => ({
      email: String(contact.email || "").trim().toLowerCase(),
      role: contact.role || "family"
    }))
    .filter((contact) => contact.email);
  if (!contacts.length) {
    setFormError(errorNode, { code: "no_recipients", message: "Add at least one email." });
    return;
  }
  const invalid = contacts.find((contact) => !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contact.email));
  if (invalid) {
    setFormError(errorNode, { code: "invalid_email", message: "Check the email addresses." });
    return;
  }
  if (!shareSourceId) {
    setFormError(errorNode, { code: "roster_required", message: "Upload a roster first." });
    return;
  }
  shareSending = true;
  if (button) {
    button.disabled = true;
    button.textContent = "Sharing…";
  }
  try {
    const gender = shareGender || null;
    const data = await api.post("/api/my-roster/share", {
      contacts,
      gender: gender || undefined,
      sourceId: shareSourceId
    });
    const failed = (data.results || []).filter((result) => !result.sent);
    if (failed.length) {
      toast(`Shared with ${data.sent} of ${contacts.length}; ${failed.length} failed.`, "error");
      if (statusNode) {
        statusNode.textContent = failed
          .map((result) => `${result.email}: ${result.reason || "failed"}`)
          .join(" · ");
      }
    } else {
      toast(`Shared with ${data.sent} ${data.sent === 1 ? "email" : "emails"}.`);
      if (statusNode) {
        statusNode.textContent = `Sent ${data.monthLabel || "this month"} to ${
          data.sent === 1 ? "1 person" : `${data.sent} people`
        }.`;
      }
    }
  } catch (error) {
    const code = error?.payload?.error;
    const message =
      code === "email_not_configured"
        ? "Email sending is not configured."
        : errorText(error);
    setFormError(errorNode, { code, message });
  } finally {
    shareSending = false;
    if (button) {
      button.disabled = false;
      button.textContent = "Share roster by email";
    }
    renderShareContacts();
  }
}

function latestRosterMonth(roster) {
  if (roster?.rosterMonth) return roster.rosterMonth;
  const iso = roster?.coverageEnd || roster?.coverageStart || roster?.uploadedAt;
  return /^\d{4}-\d{2}/.test(iso || "") ? iso.slice(0, 7) : null;
}

function formatRosterMonth(monthKey) {
  if (!/^\d{4}-\d{2}$/.test(String(monthKey || ""))) return null;
  const [year, month] = String(monthKey).split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}


async function deleteRoster(roster, button) {
  button.disabled = true;
  try {
    await api.del(`/api/my-roster/${roster.sourceId}`);
    rosterDirty = false;
    toast("Private roster removed.");
    refreshRoster();
  } catch (error) {
    toast(errorText(error), "error");
    button.disabled = false;
  }
}

function earlierRosters(rosters) {
  const details = el("details", { class: "help-panel" });
  details.appendChild(
    el("summary", {
      text: `Earlier rosters (${rosters.length}) kept in the calendar`
    })
  );
  const list = el("div", { class: "account-list", style: "margin-top:.7rem" });
  for (const roster of rosters) {
    const actions = el("div", { class: "action-row" });
    const selected = (roster.duties || []).filter((duty) => duty.selected);
    if (selected.length) {
      const clear = el(
        "button",
        { class: "button ghost small", type: "button" },
        "Clear selected"
      );
      clear.addEventListener("click", async () => {
        clear.disabled = true;
        try {
          for (const duty of selected) {
            await api.post(`/api/my-roster/duties/${duty.id}/select`, { selected: false });
          }
          rosterDirty = false;
          toast("Earlier selections cleared.");
          refreshRoster();
        } catch (error) {
          toast(errorText(error), "error");
          clear.disabled = false;
        }
      });
      actions.appendChild(clear);
    }
    const remove = el(
      "button",
      { class: "button danger small", type: "button" },
      "Delete"
    );
    remove.addEventListener("click", () => deleteRoster(roster, remove));
    actions.appendChild(remove);
    list.appendChild(
      el(
        "div",
        { class: "account-item" },
        el(
          "div",
          { class: "account-meta" },
          el("strong", { text: `Uploaded ${formatDateTime(roster.uploadedAt)}` }),
          el("span", {
            class: "fine-print",
            text: roster.coverageStart
              ? `Visible ${formatDate(roster.coverageStart)} – ${formatDate(roster.coverageEnd)}`
              : statusLabel(roster.status)
          }),
          el("span", {
            class: "fine-print",
            text: `${displayDutyCards(roster.duties || []).length} duty card${
              displayDutyCards(roster.duties || []).length === 1 ? "" : "s"
            } in the calendar${selected.length ? `, ${selected.length} selected` : ""}`
          })
        ),
        actions
      )
    );
  }
  details.appendChild(list);
  return details;
}

function rosterCard(roster) {
  const card = el("article", { class: "roster-card" });
  const deleteButton = el(
    "button",
    { class: "button danger small", type: "button" },
    "Delete"
  );
  deleteButton.addEventListener("click", () => deleteRoster(roster, deleteButton));
  const head = el(
    "div",
    { class: "roster-head" },
    el(
      "div",
      {},
      el("h3", {
        text: `Private roster • ${formatRosterMonth(roster.rosterMonth) || formatDateTime(roster.uploadedAt)}`
      }),
      el(
        "div",
        { class: "action-row", style: "margin-top:.4rem" },
        roster.status !== "parsed"
          ? badge(statusLabel(roster.status), roster.status === "needs_review" ? "possible" : "neutral")
          : null,
        roster.archived ? badge("Past month • view only", "neutral") : null,
        roster.coverageStart
          ? badge(`Visible ${formatDate(roster.coverageStart)} – ${formatDate(roster.coverageEnd)}`, "neutral")
          : null
      )
    ),
    el("div", { class: "roster-head-actions" }, deleteButton)
  );
  card.appendChild(head);

  if (roster.imageUrl) {
    card.appendChild(buildRosterImage(roster));
  }
  if (roster.coverageNotes) {
    card.appendChild(el("p", { class: "notice", text: roster.coverageNotes }));
  }
  if (roster.warnings?.length) {
    card.appendChild(
      ul("warning-list", roster.warnings)
    );
  }
  if (!roster.duties?.length) {
    card.appendChild(
      el("p", {
        class: "empty-state",
        text: roster.coverageNotes
          ? "No duties were added from this upload."
          : "We're still reading this roster. Refresh in a moment."
      })
    );
    return card;
  }
  const cards = displayDutyCards(roster.duties);
  if (!cards.length) {
    card.appendChild(
      el("p", {
        class: "empty-state",
        text: "No flight or SIM cards in this roster. Off, leave, standby, available, reserve, and visa days stay in the calendar only."
      })
    );
    return card;
  }
  const table = el("div", { class: "duty-table" });
  const orderedDuties = [...cards].sort((a, b) => {
    const aRank = dutyCardRank(a);
    const bRank = dutyCardRank(b);
    if (aRank !== bRank) return aRank - bRank;
    const aDismissed = a.dismissed ? 1 : 0;
    const bDismissed = b.dismissed ? 1 : 0;
    if (aDismissed !== bDismissed) return aDismissed - bDismissed;
    const aDate = a.startDate || "9999-12-31";
    const bDate = b.startDate || "9999-12-31";
    return aDate.localeCompare(bDate) || a.id - b.id;
  });
  const hiddenCount = orderedDuties.filter((duty) => duty.dismissed).length;
  if (hiddenCount) {
    const toggle = el(
      "button",
      { class: "text-button", type: "button" },
      showDismissedCards
        ? `Hide ${hiddenCount} hidden card${hiddenCount === 1 ? "" : "s"}`
        : `Show ${hiddenCount} hidden card${hiddenCount === 1 ? "" : "s"}`
    );
    toggle.addEventListener("click", () => {
      showDismissedCards = !showDismissedCards;
      renderRosters(lastRosterData);
    });
    table.appendChild(el("div", { class: "action-row" }, toggle));
  }
  const visibleDuties = orderedDuties.filter(
    (duty) => showDismissedCards || !duty.dismissed
  );
  if (!visibleDuties.length) {
    table.appendChild(
      el("p", {
        class: "fine-print",
        text: "All duty cards are hidden. Open the calendar to edit a trip, or show hidden cards."
      })
    );
  }
  let unknownHeadingAdded = false;
  for (const duty of visibleDuties) {
    if (isUnidentifiedDuty(duty) && !unknownHeadingAdded) {
      table.appendChild(el("p", { class: "fine-print", text: "Unidentified duty cards" }));
      unknownHeadingAdded = true;
    }
    table.appendChild(dutyRow(roster, duty));
  }
  card.appendChild(table);
  card.appendChild(
    el("p", {
      class: "fine-print",
      text:
        "Cards show flights, SIM, and unidentified items. Off, leave, standby, available, reserve, and visa days stay in the calendar. Missing dates stay missing; they are not free days."
    })
  );
  return card;
}

function buildRosterImage(roster) {
  const viewport = el("div", {
    class: "roster-image-viewport",
    attrs: { role: "group", "aria-label": "Roster screenshot. Pinch or use the zoom buttons, then drag to pan." }
  });
  const image = el("img", {
    class: "roster-image",
    src: roster.imageUrl,
    alt: "Private roster screenshot for owner review",
    loading: "lazy",
    draggable: "false"
  });
  const controls = el("div", { class: "roster-zoom-controls" });
  let scale = 1;
  let offsetX = 0;
  let offsetY = 0;
  const pointers = new Map();
  let panStart = null;
  let pinchStart = null;

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const apply = () => {
    image.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${scale})`;
    viewport.classList.toggle("zoomed", scale > 1.001);
  };
  const panBounds = () => ({
    x: Math.max(0, (viewport.clientWidth * (scale - 1)) / 2),
    y: Math.max(0, (viewport.clientHeight * (scale - 1)) / 2)
  });
  const clampPan = () => {
    const bounds = panBounds();
    offsetX = clamp(offsetX, -bounds.x, bounds.x);
    offsetY = clamp(offsetY, -bounds.y, bounds.y);
  };
  const setScale = (next) => {
    scale = clamp(next, 1, 4);
    if (scale === 1) {
      offsetX = 0;
      offsetY = 0;
    } else {
      clampPan();
    }
    apply();
  };
  const reset = () => {
    scale = 1;
    offsetX = 0;
    offsetY = 0;
    apply();
  };
  const fitToWidth = () => {
    const naturalWidth = image.naturalWidth || 1;
    const naturalHeight = image.naturalHeight || 1;
    const containScale = Math.min(
      viewport.clientWidth / naturalWidth,
      viewport.clientHeight / naturalHeight
    );
    const baseWidth = naturalWidth * containScale;
    const target = viewport.clientWidth / Math.max(1, baseWidth);
    setScale(target);
    offsetX = 0;
    offsetY = 0;
    apply();
  };
  const distanceBetweenPointers = () => {
    const values = [...pointers.values()];
    if (values.length < 2) return 0;
    return Math.hypot(values[0].x - values[1].x, values[0].y - values[1].y);
  };

  const zoomOut = el("button", {
    class: "roster-zoom-button",
    type: "button",
    text: "−",
    attrs: { "aria-label": "Zoom out" }
  });
  const zoomIn = el("button", {
    class: "roster-zoom-button",
    type: "button",
    text: "+",
    attrs: { "aria-label": "Zoom in" }
  });
  const fitButton = el("button", {
    class: "roster-zoom-button fit",
    type: "button",
    attrs: { "aria-label": "Fit roster to the container width" }
  });
  fitButton.innerHTML =
    '<svg viewBox="0 0 32 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5v10M29 5v10"/><path d="M7 10h18"/><path d="m9 7-4 3 4 3"/><path d="m23 7 4 3-4 3"/></svg>';
  const resetButton = el("button", {
    class: "roster-zoom-button reset",
    type: "button",
    text: "Reset",
    attrs: { "aria-label": "Reset roster zoom" }
  });
  zoomOut.addEventListener("click", () => setScale(scale / 1.3));
  zoomIn.addEventListener("click", () => setScale(scale * 1.3));
  fitButton.addEventListener("click", fitToWidth);
  resetButton.addEventListener("click", reset);
  controls.append(zoomOut, zoomIn, fitButton, resetButton);
  controls.addEventListener("pointerdown", (event) => event.stopPropagation());
  controls.addEventListener("wheel", (event) => event.stopPropagation());

  viewport.addEventListener(
    "pointerdown",
    (event) => {
      if (event.target.closest(".roster-zoom-controls")) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1) {
        const point = [...pointers.values()][0];
        panStart = { x: point.x, y: point.y, offsetX, offsetY };
        pinchStart = null;
        if (scale > 1.001) {
          try {
            viewport.setPointerCapture(event.pointerId);
          } catch {
            // ignore unsupported capture
          }
          viewport.classList.add("dragging");
          event.preventDefault();
        }
      } else if (pointers.size === 2) {
        pinchStart = {
          distance: distanceBetweenPointers(),
          scale,
          offsetX,
          offsetY
        };
        panStart = null;
        try {
          viewport.setPointerCapture(event.pointerId);
        } catch {
          // ignore unsupported capture
        }
        viewport.classList.add("dragging");
        event.preventDefault();
      }
    },
    { passive: false }
  );

  viewport.addEventListener(
    "pointermove",
    (event) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1 && panStart) {
        if (scale <= 1.001) return;
        offsetX = panStart.offsetX + (event.clientX - panStart.x);
        offsetY = panStart.offsetY + (event.clientY - panStart.y);
        clampPan();
        apply();
        event.preventDefault();
      } else if (pointers.size === 2 && pinchStart) {
        const distance = distanceBetweenPointers();
        if (pinchStart.distance > 0) {
          scale = clamp(pinchStart.scale * (distance / pinchStart.distance), 1, 4);
          offsetX = pinchStart.offsetX;
          offsetY = pinchStart.offsetY;
          if (scale === 1) {
            offsetX = 0;
            offsetY = 0;
          } else {
            clampPan();
          }
          apply();
        }
        event.preventDefault();
      }
    },
    { passive: false }
  );

  const endPointer = (event) => {
    pointers.delete(event.pointerId);
    if (pointers.size === 1) {
      const point = [...pointers.values()][0];
      panStart = { x: point.x, y: point.y, offsetX, offsetY };
      pinchStart = null;
    } else {
      panStart = null;
      pinchStart = null;
    }
    if (!pointers.size) viewport.classList.remove("dragging");
  };
  viewport.addEventListener("pointerup", endPointer);
  viewport.addEventListener("pointercancel", endPointer);
  viewport.addEventListener("pointerleave", (event) => {
    if (event.buttons === 0) endPointer(event);
  });
  viewport.addEventListener(
    "wheel",
    (event) => {
      if (event.target.closest(".roster-zoom-controls")) return;
      event.preventDefault();
      setScale(scale * (event.deltaY < 0 ? 1.12 : 0.89));
    },
    { passive: false }
  );
  image.addEventListener("load", apply);

  viewport.append(image, controls);
  return el(
    "div",
    { class: "roster-image-wrap" },
    viewport,
    el("p", {
      class: "fine-print",
      text: "Pinch or use +/− to zoom. Drag with one finger to pan when zoomed in."
    })
  );
}

function dutyRow(roster, duty) {
  const row = el("div", {
    class: `duty-row ${duty.uncertain ? "uncertain" : ""} ${duty.selected ? "selected" : ""} ${
      duty.dismissed ? "dismissed" : ""
    }`,
    dataset: { dutyId: duty.id }
  });
  const select = el("input", {
    type: "checkbox",
    checked: duty.selected,
    attrs: { "aria-label": "Willing to exchange this duty" },
    onchange: async (event) => {
      try {
        await api.post(`/api/my-roster/duties/${duty.id}/select`, { selected: event.target.checked });
        rosterDirty = false;
        row.classList.toggle("selected", event.target.checked);
        toast(event.target.checked ? "Marked as willing to exchange." : "Removed from willing to exchange.");
        window.dispatchEvent(new CustomEvent("roster-selection-changed"));
      } catch (error) {
        event.target.checked = !event.target.checked;
        toast(errorText(error), "error");
      }
    }
  });
  if (duty.category === "flight" && duty.flightType) {
    row.appendChild(
      el("span", {
        class: `flight-type-pill ${duty.flightType === "TA" ? "ta" : "lo"}`,
        text: duty.flightType,
        attrs: {
          title: duty.flightType === "TA" ? "Turnaround" : "Layover"
        }
      })
    );
  }
  const archived = Boolean(duty.archived);
  if (archived) {
    row.classList.add("archived");
    select.disabled = true;
  }
  row.appendChild(
    el(
      "label",
      { class: "select-line" },
      select,
      el("span", {
        text: archived ? "Past month — view only" : "Willing to exchange"
      })
    )
  );

  const fields = el("div", { class: "field-grid" });
  const start = el("input", {
    type: "text",
    inputmode: "numeric",
    maxlength: "10",
    value: formatDateField(duty.startDate),
    placeholder: "DD/MM/YYYY",
    attrs: { "aria-label": "Duty start date in DD/MM/YYYY format", "data-date-picker": "true" }
  });
  const end = el("input", {
    type: "text",
    inputmode: "numeric",
    maxlength: "10",
    value: formatDateField(duty.endDate),
    placeholder: "DD/MM/YYYY",
    attrs: { "aria-label": "Duty end date in DD/MM/YYYY format", "data-date-picker": "true" }
  });
  const code = el("input", {
    type: "text",
    maxlength: "8",
    value: duty.dutyCode || duty.flightNumber || "",
    placeholder: "e.g. 81451 or 508-A",
    attrs: { "aria-label": "Duty code, kept as text" }
  });
  const route = el("input", {
    type: "text",
    value: duty.route || "",
    placeholder: "e.g. GIG-EZE-GIG",
    attrs: { "aria-label": "Ordered route" }
  });
  const isFlight = duty.category === "flight";
  const categoryRoot = el("div", { class: "compact-dd duty-card-category" });
  const categoryTrigger = el("button", {
    class: "market-compact-select compact-dd-trigger",
    type: "button",
    attrs: { "aria-label": "Duty category" }
  });
  categoryTrigger.appendChild(el("span", { class: "compact-dd-text", text: "Unknown" }));
  categoryRoot.appendChild(categoryTrigger);
  const categoryDropdown = createDropdown({
    root: categoryRoot,
    items: CATEGORY_OPTIONS,
    value: duty.category || "unknown",
    align: isFlight ? "left" : "center",
    onChange: () => flush()
  });
  if (categoryDropdown) dutyCardDropdowns.push(categoryDropdown);
  let augmentingLine = null;
  if (isFlight) {
    const augmentingCheck = el("input", {
      type: "checkbox",
      checked: Boolean(duty.augmenting),
      attrs: {
        "aria-label": "Mark this trip as augmenting (prefix the flight number with 5)"
      }
    });
    if (archived) augmentingCheck.disabled = true;
    augmentingLine = el(
      "label",
      { class: "checkline augmenting-line" },
      augmentingCheck,
      el("span", { text: "Augmenting trip" })
    );
    augmentingCheck.addEventListener("change", (event) => {
      if (archived) {
        event.target.checked = false;
        return;
      }
      const currentCode = code.value.trim();
      const base =
        duty.flightNumber ||
        (duty.augmenting && /^5\d{3,4}$/.test(currentCode) ? currentCode.slice(1) : currentCode);
      if (!base) {
        event.target.checked = false;
        toast("Add a flight number first.", "error");
        return;
      }
      duty.augmenting = event.target.checked;
      duty.flightNumber = base;
      code.value = duty.augmenting ? `5${base}` : base;
      duty.dutyCode = code.value || null;
      flush();
      toast(
        duty.augmenting
          ? `Augmenting trip marked: ${code.value}.`
          : `Augmenting removed: ${code.value || "no code"}.`
      );
    });
  }
  const categoryField = el(
    "label",
    { class: `category-field${isFlight ? "" : " category-field--wide"}` },
    "Category",
    categoryRoot
  );
  fields.append(
    el("label", {}, "Start date", start),
    el("label", {}, "End date", end),
    el("label", {}, "Duty code", code),
    el("label", {}, "Route", route),
    categoryField
  );
  if (isFlight && augmentingLine) {
    fields.append(el("div", { class: "category-augmenting" }, augmentingLine));
  }
  enhanceDatePicker(start);
  enhanceDatePicker(end);
  applyRouteMask(route);
  row.appendChild(fields);
  if (duty.category === "flight") {
    const inferredNumbers = [
      ...new Set((duty.inferredFlights || []).map((item) => item.flightNumber).filter(Boolean))
    ];
    if (!duty.dutyCode && inferredNumbers.length) {
      row.appendChild(
        el("p", {
          class: "fine-print",
          text: `Suggested: ${inferredNumbers.join(" or ")}`
        })
      );
    }
  }
  const actions = el("div", { class: "action-row" });
  const saveStatus = el("span", { class: "fine-print", attrs: { "aria-live": "polite" } });
  let saveTimer = null;
  let saving = false;
  let saveAgain = false;
  let removed = false;
  let lastSaved = "";

  const payload = () => {
    const startValue = parseDateField(start.value);
    if (startValue.error) return { error: startValue.error };
    const endValue = parseDateField(end.value);
    if (endValue.error) return { error: endValue.error };
    if (startValue.iso && endValue.iso && endValue.iso < startValue.iso) {
      return { error: "End date must be on or after the start date." };
    }
    return {
      data: {
        start_date: startValue.iso,
        end_date: endValue.iso,
        duty_code: code.value.trim(),
        route: route.value.trim(),
        category: categoryDropdown.getValue(),
        augmenting: duty.augmenting ? 1 : 0
      }
    };
  };

  const persist = async () => {
    if (removed) return;
    const result = payload();
    if (result.error) {
      saveStatus.textContent = result.error;
      saveStatus.style.color = "var(--danger)";
      return;
    }
    const signature = JSON.stringify(result.data);
    if (signature === lastSaved) {
      saveStatus.textContent = "Saved";
      saveStatus.style.color = "";
      return;
    }
    if (saving) {
      saveAgain = true;
      return;
    }
    saving = true;
    saveStatus.textContent = "Saving…";
    saveStatus.style.color = "";
    try {
      await api.put(`/api/my-roster/duties/${duty.id}`, result.data);
      lastSaved = signature;
      duty.startDate = result.data.start_date;
      duty.endDate = result.data.end_date;
      duty.dutyCode = result.data.duty_code || null;
      duty.route = result.data.route || null;
      duty.category = result.data.category;
      const savedCode = result.data.duty_code || "";
      duty.flightNumber =
        duty.augmenting && /^5\d{3,4}$/.test(savedCode)
          ? savedCode.slice(1)
          : savedCode || null;
      start.value = formatDateField(duty.startDate);
      end.value = formatDateField(duty.endDate);
      code.value = duty.dutyCode || "";
      route.value = duty.route || "";
      rosterDirty = false;
      saveStatus.textContent = "Saved";
      saveStatus.style.color = "var(--ok)";
      renderCalendar(lastRosterData);
      window.dispatchEvent(new CustomEvent("roster-duty-saved"));
    } catch (error) {
      saveStatus.textContent = errorText(error);
      saveStatus.style.color = "var(--danger)";
    } finally {
      saving = false;
      if (saveAgain) {
        saveAgain = false;
        scheduleSave(250);
      }
    }
  };

  const scheduleSave = (delay = 900) => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void persist();
    }, delay);
  };
  const flush = () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    void persist();
  };

  for (const input of [start, end, code, route]) {
    input.addEventListener("input", () => scheduleSave(900));
    input.addEventListener("change", flush);
    input.addEventListener("blur", flush);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        flush();
      }
    });
  }
  actions.appendChild(saveStatus);

  const saveHide = el(
    "button",
    { class: "button primary small", type: "button" },
    duty.dismissed ? "Restore card" : "Save & hide card"
  );
  saveHide.addEventListener("click", async () => {
    saveHide.disabled = true;
    try {
      if (!duty.dismissed) {
        const result = payload();
        if (result.error) {
          saveStatus.textContent = result.error;
          saveStatus.style.color = "var(--danger)";
          saveHide.disabled = false;
          return;
        }
        await api.put(`/api/my-roster/duties/${duty.id}`, result.data);
        lastSaved = JSON.stringify(result.data);
        await api.post(`/api/my-roster/duties/${duty.id}/dismiss`, { dismissed: true });
        duty.dismissed = true;
        toast("Card saved and hidden. Edit the trip from the calendar anytime.");
      } else {
        await api.post(`/api/my-roster/duties/${duty.id}/dismiss`, { dismissed: false });
        duty.dismissed = false;
        toast("Card restored.");
      }
      rosterDirty = false;
      window.dispatchEvent(new CustomEvent("roster-selection-changed"));
    } catch (error) {
      toast(errorText(error), "error");
      saveHide.disabled = false;
    }
  });

  const spansDays = Boolean(duty.startDate) && (duty.endDate || duty.startDate) > duty.startDate;
  const splitButton = el(
    "button",
    {
      class: "button ghost small",
      type: "button",
      disabled: !spansDays,
      attrs: spansDays ? {} : { title: "Only multi-day trips can be split" }
    },
    "Split"
  );
  splitButton.addEventListener("click", () => openDutySplit(duty));
  const mergeButton = el("button", { class: "button ghost small", type: "button" }, "Merge");
  mergeButton.addEventListener("click", () => openDutyMerge(roster, duty));

  const remove = el(
    "button",
    { class: "button danger small", type: "button" },
    "Delete duty"
  );
  remove.addEventListener("click", async () => {
    removed = true;
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    remove.disabled = true;
    try {
      await api.del(`/api/my-roster/duties/${duty.id}`);
      rosterDirty = false;
      toast("Duty card deleted.");
      window.dispatchEvent(new CustomEvent("roster-selection-changed"));
    } catch (error) {
      removed = false;
      toast(errorText(error), "error");
      remove.disabled = false;
    }
  });
  const actionGrid = el("div", { class: "duty-actions-grid" });
  actionGrid.append(saveHide, splitButton, remove, mergeButton);
  row.appendChild(actionGrid);
  if (duty.dismissed) actions.appendChild(badge("Hidden from list", "neutral"));
  if (duty.uncertain) actions.appendChild(badge("Needs review", "possible"));
  if (duty.evidence?.manualSplit || duty.evidence?.splitFrom) {
    const mark = el("span", {
      class: "split-mark",
      attrs: { title: "Split from the calendar", "aria-label": "Split from the calendar" }
    });
    mark.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12"/></svg>';
    actions.appendChild(mark);
  }
  row.appendChild(actions);
  const reasons =
    duty.evidence?.uncertainReasons ||
    (Array.isArray(duty.evidence?.evidence?.uncertainReasons) ? duty.evidence.evidence.uncertainReasons : []);
  if (duty.uncertain && reasons.length) {
    row.appendChild(el("p", { class: "warning-line", text: reasons.join("; ") }));
  }
  if (reasons.some((reason) => /base return only/i.test(String(reason)))) {
    row.appendChild(
      el("p", {
        class: "fine-print",
        text: "Safe to delete — base return only, no flight destination."
      })
    );
  }
  if (!duty.startDate) {
    row.appendChild(el("p", { class: "warning-line", text: "Add a date so this trip can be matched." }));
  }
  if (archived) {
    for (const input of [start, end, code, route]) input.disabled = true;
    categoryTrigger.disabled = true;
    saveHide.disabled = true;
    splitButton.disabled = true;
    mergeButton.disabled = true;
    remove.disabled = true;
    saveStatus.textContent = "Past month — read only";
  }
  return row;
}

function formatDateField(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ""))) return "";
  const [year, month, day] = String(iso).split("-");
  return `${day}/${month}/${year}`;
}

function parseDateField(value) {
  const text = String(value || "").trim();
  if (!text) return { iso: null, error: null };
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return { iso: text, error: null };
  }
  const match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return { iso: null, error: "Use DD/MM/YYYY for dates." };
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return { iso: null, error: "Use a valid DD/MM/YYYY date." };
  }
  return {
    iso: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    error: null
  };
}

function shiftCalendar(amount) {
  if (!lastRosterData) return;
  const months = rosterMonths(lastRosterData);
  if (!months.length) return;
  const current = calendarMonthKey || months[months.length - 1];
  let index = months.indexOf(current);
  if (index === -1) index = months.length - 1;
  calendarMonthKey = months[Math.max(0, Math.min(months.length - 1, index + amount))];
  renderCalendar(lastRosterData);
  renderRosterShare(lastRosterData);
}

function rosterMonths(data) {
  const keys = new Set();
  for (const roster of data?.rosters || []) {
    for (const duty of roster.duties || []) {
      if (duty.startDate) keys.add(duty.startDate.slice(0, 7));
      if (duty.endDate) keys.add(duty.endDate.slice(0, 7));
      if (duty.category === "flight" && duty.flightDate) {
        keys.add(duty.flightDate.slice(0, 7));
      }
    }
  }
  return [...keys].sort();
}

function sourceForDate(data, iso) {
  const month = iso.slice(0, 7);
  const rosters = (data?.rosters || []).filter(
    (roster) =>
      !roster.imageHidden &&
      !roster.archived &&
      roster.status !== "deleted" &&
      !roster.calendarRejected
  );
  const match = rosters.find(
    (roster) =>
      roster.rosterMonth === month ||
      (roster.duties || []).some((duty) => (duty.startDate || "").slice(0, 7) === month)
  );
  return match?.sourceId || null;
}

function renderCalendar(data) {
  const container = document.getElementById("rosterCalendar");
  const label = document.getElementById("calendarMonthLabel");
  if (!container) return;
  clear(container);
  const duties = [];
  const partial = [];
  const seenDuties = new Set();
  for (const roster of data?.rosters || []) {
    for (const duty of roster.duties || []) {
      if (duty.startDate) {
        const key = [
          duty.startDate,
          duty.endDate || duty.startDate,
          duty.category || "",
          duty.dutyCode || "",
          duty.route || ""
        ].join("|");
        if (seenDuties.has(key)) continue;
        seenDuties.add(key);
        duties.push(duty);
      } else {
        partial.push(duty);
      }
    }
  }
  const months = rosterMonths(data);
  if (!months.length) {
    label.textContent = "No dated duties";
    container.appendChild(el("p", { class: "empty-state", text: "Upload a roster with visible dates to build the monthly calendar." }));
  } else {
    if (!calendarMonthKey || !months.includes(calendarMonthKey)) {
      const latest = latestRosterMonth(data?.rosters?.[0]);
      calendarMonthKey = latest && months.includes(latest) ? latest : months[months.length - 1];
    }
    const [year, month] = calendarMonthKey.split("-").map(Number);
    label.textContent = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(
      new Date(Date.UTC(year, month - 1, 1))
    );
    const grid = el("div", { class: `roster-calendar${splitMode ? " split-mode" : ""}` });
    if (splitMode) {
      container.appendChild(
        el("p", {
          class: "calendar-split-hint",
          text: "Tap the scissors between two days to split a merged trip there."
        })
      );
    }
    for (const name of ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) {
      grid.appendChild(el("div", { class: "calendar-weekday", text: name }));
    }
    const first = new Date(Date.UTC(year, month - 1, 1));
    const offset = (first.getUTCDay() + 6) % 7;
    const start = new Date(first.getTime() - offset * 86_400_000);
    for (let index = 0; index < 42; index += 1) {
      const date = new Date(start.getTime() + index * 86_400_000);
      const iso = date.toISOString().slice(0, 10);
      const inMonth = date.getUTCMonth() === month - 1;
      const day = el("div", { class: `calendar-day ${inMonth ? "" : "outside"}` });
      day.appendChild(el("div", { class: "calendar-day-number", text: String(date.getUTCDate()) }));
      let dayHasDuty = false;
      for (const duty of duties) {
        const end = duty.endDate || duty.startDate;
        const displayStart =
          duty.category === "flight" && duty.flightDate ? duty.flightDate : duty.startDate;
        if (iso < displayStart || iso > end) continue;
        const text =
          duty.category === "off"
            ? "OFF"
            : duty.category === "training"
              ? "TRG"
              : duty.category === "sim"
                ? "SIM"
              : duty.category === "office"
                ? "OFFICE"
              : duty.category === "sby"
                ? "SBY"
              : duty.category === "rsv"
                ? "RSV"
              : duty.category === "avbl"
                ? "AVBL"
              : duty.category === "rest"
                ? "REST"
              : [duty.dutyCode, duty.route].filter(Boolean).join(" ") || duty.category;
        const chip = el("button", {
          type: "button",
          class: `calendar-duty ${duty.category || "unknown"} ${duty.selected ? "selected" : ""} ${
            duty.uncertain ? "uncertain" : ""
          } ${duty.archived ? "archived" : ""}`,
          text,
          attrs: {
            title: `${text} • ${displayStart}${
              duty.endDate && duty.endDate !== displayStart ? ` to ${duty.endDate}` : ""
            } • ${duty.archived ? "Past month — view only" : "Click to edit"}`,
            ...(duty.archived ? { disabled: "disabled" } : {})
          },
          onclick: duty.archived ? undefined : () => openDutyEditor(duty)
        });
        day.appendChild(chip);
        dayHasDuty = true;
      }
      if (splitMode && index % 7 !== 6) {
        const nextIso = new Date(date.getTime() + 86_400_000).toISOString().slice(0, 10);
        const spanning = duties.find((duty) => {
          if (duty.archived) return false;
          const end = duty.endDate || duty.startDate;
          const displayStart =
            duty.category === "flight" && duty.flightDate ? duty.flightDate : duty.startDate;
          return displayStart <= iso && end >= nextIso;
        });
        if (spanning) {
          const scissors = el("button", {
            class: "calendar-split",
            type: "button",
            attrs: { title: "Split here", "aria-label": "Split trip between these two days" }
          });
          scissors.innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12"/></svg>';
          scissors.addEventListener("click", (event) => {
            event.stopPropagation();
            openDutySplit(spanning, nextIso);
          });
          day.appendChild(scissors);
        }
      }
      if (!dayHasDuty && inMonth) {
        const sourceId = sourceForDate(data, iso);
        if (sourceId) {
          day.classList.add("calendar-day-addable");
          day.setAttribute("role", "button");
          day.tabIndex = 0;
          day.title = "Add a duty on this day";
          day.addEventListener("click", () => openDutyCreator(sourceId, iso));
          day.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              openDutyCreator(sourceId, iso);
            }
          });
        }
      }
      grid.appendChild(day);
    }
    container.appendChild(grid);
  }
  if (partial.length) {
    container.appendChild(el("p", { class: "warning-line", text: `${partial.length} dut${partial.length === 1 ? "y still needs" : "ies still need"} a date. Add ${partial.length === 1 ? "it" : "them"} below.` }));
  }
}

function midSplitDate(duty) {
  const start = duty.startDate;
  const end = duty.endDate || duty.startDate;
  if (!start || !end) return "";
  const a = Date.parse(`${start}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return end;
  const mid = new Date(a + Math.round((b - a) / 2 / 86_400_000) * 86_400_000);
  return mid.toISOString().slice(0, 10);
}

function dutyChipLabel(duty) {
  return [duty.dutyCode, duty.route].filter(Boolean).join(" ") || formatDate(duty.startDate);
}

function openDutySplit(duty, defaultIso) {
  splitTarget = duty;
  const hint = document.getElementById("dutySplitHint");
  const title = duty.route || duty.dutyCode || "this trip";
  if (hint) hint.textContent = `Split ${title}. The second trip starts on the date you pick.`;
  document.getElementById("dutySplitDate").value = formatDateField(defaultIso || midSplitDate(duty));
  document.getElementById("dutySplitError").textContent = "";
  document.getElementById("dutySplitModal").hidden = false;
  setTimeout(() => document.getElementById("dutySplitDate").focus(), 60);
}

function closeDutySplit() {
  const modal = document.getElementById("dutySplitModal");
  if (modal) modal.hidden = true;
  splitTarget = null;
}

async function submitDutySplit(event) {
  event.preventDefault();
  if (!splitTarget) return;
  const errorNode = document.getElementById("dutySplitError");
  errorNode.textContent = "";
  const parsed = parseDateField(document.getElementById("dutySplitDate").value);
  if (parsed.error) {
    errorNode.textContent = parsed.error;
    return;
  }
  const button = event.currentTarget.querySelector("button[type='submit']");
  if (button) button.disabled = true;
  try {
    await api.post(`/api/my-roster/duties/${splitTarget.id}/split`, { splitDate: parsed.iso });
    closeDutySplit();
    rosterDirty = false;
    toast("Trip split. Both parts are in the calendar now.");
    refreshRoster();
  } catch (error) {
    setFormError(errorNode, error);
  } finally {
    if (button) button.disabled = false;
  }
}

function adjacentDuty(roster, duty) {
  const list = displayDutyCards(roster.duties || []).filter(
    (item) => item.id !== duty.id && item.startDate && !item.archived
  );
  const after = list
    .filter((item) => String(item.startDate) >= String(duty.endDate || duty.startDate))
    .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)))[0];
  if (after) return after;
  return (
    list
      .filter((item) => String(item.endDate || item.startDate) <= String(duty.startDate))
      .sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)))[0] || null
  );
}

function openDutyMerge(roster, duty) {
  const other = adjacentDuty(roster, duty);
  if (!other) {
    toast("No adjacent trip to merge with.", "error");
    return;
  }
  mergeTarget = duty;
  mergeOther = other;
  const from = duty.startDate <= other.startDate ? duty.startDate : other.startDate;
  const to = (duty.endDate || duty.startDate) >= (other.endDate || other.startDate)
    ? duty.endDate || duty.startDate
    : other.endDate || other.startDate;
  document.getElementById("dutyMergeText").textContent =
    `Merge ${dutyChipLabel(duty)} with ${dutyChipLabel(other)} into one trip, ${formatDate(from)} to ${formatDate(to)}.`;
  document.getElementById("dutyMergeError").textContent = "";
  document.getElementById("dutyMergeModal").hidden = false;
}

function closeDutyMerge() {
  const modal = document.getElementById("dutyMergeModal");
  if (modal) modal.hidden = true;
  mergeTarget = null;
  mergeOther = null;
}

async function submitDutyMerge() {
  if (!mergeTarget || !mergeOther) return;
  const errorNode = document.getElementById("dutyMergeError");
  errorNode.textContent = "";
  const button = document.getElementById("confirmDutyMerge");
  if (button) button.disabled = true;
  try {
    await api.post(`/api/my-roster/duties/${mergeTarget.id}/merge`, {
      mergeWithId: mergeOther.id
    });
    closeDutyMerge();
    rosterDirty = false;
    toast("Trips merged into one.");
    refreshRoster();
  } catch (error) {
    setFormError(errorNode, error);
  } finally {
    if (button) button.disabled = false;
  }
}

function openDutyEditor(duty) {
  editingDuty = duty;
  creatingDuty = null;
  const title = duty.route || duty.dutyCode || (duty.category === "unknown" ? "Unknown duty" : "Edit trip");
  document.getElementById("dutyEditTitle").textContent = `Edit ${title}`;
  document.getElementById("dutyEditStart").value = formatDateField(duty.startDate);
  document.getElementById("dutyEditEnd").value = formatDateField(duty.endDate);
  document.getElementById("dutyEditCode").value = duty.dutyCode || "";
  document.getElementById("dutyEditRoute").value = duty.route || "";
  dutyEditCategoryDropdown?.setValue(duty.category || "unknown");
  document.getElementById("dutyEditError").textContent = "";
  const toggleCard = document.getElementById("dutyEditToggleCard");
  toggleCard.hidden = false;
  toggleCard.textContent = duty.dismissed ? "Show card in list" : "Hide card from list";
  document.getElementById("dutyEditDelete").hidden = false;
  document.getElementById("dutyEditModal").hidden = false;
  setTimeout(() => document.getElementById("dutyEditStart").focus(), 60);
}

function openDutyCreator(sourceId, iso) {
  if (!sourceId || !iso) return;
  creatingDuty = { sourceId, date: iso };
  editingDuty = null;
  document.getElementById("dutyEditTitle").textContent = "Add duty";
  document.getElementById("dutyEditStart").value = formatDateField(iso);
  document.getElementById("dutyEditEnd").value = formatDateField(iso);
  document.getElementById("dutyEditCode").value = "";
  document.getElementById("dutyEditRoute").value = "";
  dutyEditCategoryDropdown?.setValue("rest");
  document.getElementById("dutyEditError").textContent = "";
  document.getElementById("dutyEditToggleCard").hidden = true;
  document.getElementById("dutyEditDelete").hidden = true;
  document.getElementById("dutyEditModal").hidden = false;
  setTimeout(() => document.getElementById("dutyEditStart").focus(), 60);
}

function closeDutyEditor() {
  const modal = document.getElementById("dutyEditModal");
  if (modal) modal.hidden = true;
  editingDuty = null;
  creatingDuty = null;
  const toggleCard = document.getElementById("dutyEditToggleCard");
  if (toggleCard) toggleCard.hidden = false;
  const deleteButton = document.getElementById("dutyEditDelete");
  if (deleteButton) deleteButton.hidden = false;
}

async function saveDutyEditor(event) {
  event.preventDefault();
  if (!editingDuty && !creatingDuty) return;
  const errorNode = document.getElementById("dutyEditError");
  errorNode.textContent = "";
  const startValue = parseDateField(document.getElementById("dutyEditStart").value);
  if (startValue.error) {
    errorNode.textContent = startValue.error;
    document.getElementById("dutyEditStart").focus();
    return;
  }
  const endValue = parseDateField(document.getElementById("dutyEditEnd").value);
  if (endValue.error) {
    errorNode.textContent = endValue.error;
    document.getElementById("dutyEditEnd").focus();
    return;
  }
  if (startValue.iso && endValue.iso && endValue.iso < startValue.iso) {
    errorNode.textContent = "End date must be on or after the start date.";
    document.getElementById("dutyEditEnd").focus();
    return;
  }
  const form = document.getElementById("dutyEditForm");
  const button = form.querySelector("button[type='submit']");
  button.disabled = true;
  const wasCreating = Boolean(creatingDuty);
  const body = {
    start_date: startValue.iso,
    end_date: endValue.iso,
    duty_code: document.getElementById("dutyEditCode").value.trim(),
    route: document.getElementById("dutyEditRoute").value.trim(),
    category: dutyEditCategoryDropdown?.getValue() || "unknown"
  };
  try {
    if (wasCreating) {
      await api.post("/api/my-roster/duties", { sourceId: creatingDuty.sourceId, ...body });
    } else {
      await api.put(`/api/my-roster/duties/${editingDuty.id}`, body);
    }
    rosterDirty = false;
    closeDutyEditor();
    toast(wasCreating ? "Duty added." : "Trip updated.");
    refreshRoster();
    window.dispatchEvent(new CustomEvent("roster-duty-saved"));
  } catch (error) {
    setFormError(errorNode, error);
    button.disabled = false;
  }
}

async function toggleDutyCard() {
  if (!editingDuty) return;
  const button = document.getElementById("dutyEditToggleCard");
  button.disabled = true;
  const next = !editingDuty.dismissed;
  try {
    await api.post(`/api/my-roster/duties/${editingDuty.id}/dismiss`, { dismissed: next });
    toast(next ? "Card hidden. Edit it from the calendar anytime." : "Card restored.");
    closeDutyEditor();
    refreshRoster();
  } catch (error) {
    setFormError(document.getElementById("dutyEditError"), error);
    button.disabled = false;
  }
}

async function deleteDutyFromEditor() {
  if (!editingDuty) return;
  const button = document.getElementById("dutyEditDelete");
  button.disabled = true;
  try {
    await api.del(`/api/my-roster/duties/${editingDuty.id}`);
    rosterDirty = false;
    closeDutyEditor();
    toast("Trip deleted.");
    refreshRoster();
    window.dispatchEvent(new CustomEvent("roster-selection-changed"));
  } catch (error) {
    setFormError(document.getElementById("dutyEditError"), error);
    button.disabled = false;
  }
}

function statusLabel(status) {
  const value = String(status || "").toLowerCase();
  if (value === "parsed" || value === "done") return "Ready";
  if (value === "needs_review" || value === "issues") return "Needs review";
  if (value === "queued" || value === "processing") return "Reading roster";
  if (value === "failed") return "Couldn't read";
  return String(status || "unknown").replaceAll("_", " ");
}

function ul(className, items) {
  const list = el("ul", { class: className });
  for (const item of items) list.appendChild(el("li", { text: item }));
  return list;
}
