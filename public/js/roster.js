import { api } from "./api.js";
import {
  badge,
  clear,
  confirmAction,
  el,
  errorText,
  formatDate,
  formatDateTime,
  setFormError,
  toast
} from "./ui.js";

let initialized = false;
let loading = false;

const CATEGORY_OPTIONS = [
  { value: "flight", label: "Flight" },
  { value: "off", label: "Off" },
  { value: "training", label: "Training" },
  { value: "other", label: "Other duty" },
  { value: "unknown", label: "Unknown" }
];

export function initRoster() {
  if (initialized) return;
  initialized = true;
  document.getElementById("refreshRoster").addEventListener("click", () => refreshRoster(true));
  document.getElementById("personalUploadForm").addEventListener("submit", uploadRoster);
  document.getElementById("changePasswordForm").addEventListener("submit", changePassword);
  document.getElementById("staffNumberForm").addEventListener("submit", saveStaffNumber);
  api.get("/api/session").then((session) => {
    const node = document.getElementById("accountUsername");
    if (node && session.user) node.textContent = `${session.user.displayName} (@${session.user.username})`;
  }).catch(() => {});
  refreshRoster();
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
        text: "A complete staff-number username, referral ID, and referrer staff number unlocks unmasked staff IDs in Market."
      })
    )
  );
  const input = document.getElementById("profileStaffNumber");
  if (input && !input.matches(":focus")) input.value = account.staffNumber || "";
}

async function saveStaffNumber(event) {
  event.preventDefault();
  const errorNode = document.getElementById("profileError");
  setFormError(errorNode, null);
  const input = document.getElementById("profileStaffNumber");
  try {
    await api.put("/api/auth/profile", { staffNumber: input.value.trim() });
    toast("Staff number saved.");
    refreshRoster();
  } catch (error) {
    setFormError(errorNode, error);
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

export async function refreshRoster(showToast = false) {
  if (loading) return;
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
  const caption = document.getElementById("personalCaption").value;
  if (!files.length) {
    setFormError(errorNode, { code: "image_required" });
    return;
  }
  const button = event.currentTarget.querySelector("button[type='submit']");
  button.disabled = true;
  let succeeded = 0;
  try {
    for (const file of files) {
      const form = new FormData();
      form.append("kind", "personal");
      form.append("image", file);
      form.append("caption", caption);
      await api.upload("/api/uploads", form);
      succeeded += 1;
    }
    document.getElementById("personalUploadForm").reset();
    toast(`${succeeded} roster image${succeeded === 1 ? "" : "s"} queued for local OCR.`);
    await refreshRoster();
  } catch (error) {
    setFormError(errorNode, error);
    if (succeeded) toast(`${succeeded} uploaded before an error.`, "error");
  } finally {
    button.disabled = false;
  }
}

function renderRosters(data) {
  const container = document.getElementById("rosterList");
  clear(container);
  const rosters = data.rosters || [];
  if (!rosters.length) {
    container.appendChild(
      el(
        "div",
        { class: "empty-state" },
        el("strong", { text: "No private roster uploaded yet." }),
        el("p", { text: "Upload one or more roster images, then review the parsed timeline and select outgoing duties." })
      )
    );
    return;
  }
  const summary = el(
    "p",
    { class: "notice" },
    el("strong", { text: `${data.selectedOutgoingCount || 0} outgoing duty selected. ` }),
    data.note
  );
  container.appendChild(summary);
  for (const roster of rosters) container.appendChild(rosterCard(roster));
}

function rosterCard(roster) {
  const card = el("article", { class: "roster-card" });
  const head = el(
    "div",
    { class: "roster-head" },
    el(
      "div",
      {},
      el("h3", { text: `Private roster • ${formatDateTime(roster.uploadedAt)}` }),
      el(
        "div",
        { class: "action-row", style: "margin-top:.4rem" },
        badge(statusLabel(roster.status), roster.status === "needs_review" ? "possible" : "neutral"),
        roster.coverageStart
          ? badge(`Visible ${formatDate(roster.coverageStart)} – ${formatDate(roster.coverageEnd)}`, "neutral")
          : null
      )
    ),
    el(
      "button",
      {
        class: "button danger small",
        type: "button",
        onclick: async () => {
          if (!confirmAction("Delete this private roster and its source image?")) return;
          try {
            await api.del(`/api/my-roster/${roster.sourceId}`);
            toast("Private roster removed.");
            refreshRoster();
          } catch (error) {
            toast(errorText(error), "error");
          }
        }
      },
      "Delete"
    )
  );
  card.appendChild(head);

  if (roster.imageUrl) {
    card.appendChild(
      el("img", {
        class: "roster-image",
        src: roster.imageUrl,
        alt: "Private roster screenshot for owner review",
        loading: "lazy"
      })
    );
  }
  if (roster.warnings?.length) {
    card.appendChild(
      ul("warning-list", roster.warnings)
    );
  }
  if (!roster.duties?.length) {
    card.appendChild(
      el("p", { class: "empty-state", text: "Queued or no readable duties. OCR may still be running; refresh in a moment." })
    );
    return card;
  }
  const table = el("div", { class: "duty-table" });
  for (const duty of roster.duties) table.appendChild(dutyRow(roster, duty));
  card.appendChild(table);
  card.appendChild(
    el("p", {
      class: "fine-print",
      text:
        "Corrections are saved as overrides and survive OCR reruns. Unknown or unpictured dates remain unknown, not free."
    })
  );
  return card;
}

function dutyRow(roster, duty) {
  const row = el("div", {
    class: `duty-row ${duty.uncertain ? "uncertain" : ""} ${duty.selected ? "selected" : ""}`,
    dataset: { dutyId: duty.id }
  });
  const select = el("input", {
    type: "checkbox",
    checked: duty.selected,
    attrs: { "aria-label": "Select this duty as outgoing" },
    onchange: async (event) => {
      try {
        await api.post(`/api/my-roster/duties/${duty.id}/select`, { selected: event.target.checked });
        row.classList.toggle("selected", event.target.checked);
        toast(event.target.checked ? "Marked as willing to exchange." : "Outgoing selection removed.");
        window.dispatchEvent(new CustomEvent("roster-selection-changed"));
      } catch (error) {
        event.target.checked = !event.target.checked;
        toast(errorText(error), "error");
      }
    }
  });
  row.appendChild(
    el(
      "label",
      { class: "select-line" },
      select,
      el("span", { text: duty.selected ? "Selected outgoing duty" : "Willing to exchange" })
    )
  );

  const fields = el("div", { class: "field-grid" });
  const start = el("input", {
    type: "date",
    value: duty.startDate || "",
    attrs: { "aria-label": "Duty start date" }
  });
  const end = el("input", {
    type: "date",
    value: duty.endDate || "",
    attrs: { "aria-label": "Duty end date" }
  });
  const code = el("input", {
    type: "text",
    inputmode: "numeric",
    maxlength: "4",
    value: duty.dutyCode || "",
    placeholder: "045",
    attrs: { "aria-label": "Duty code, kept as text" }
  });
  const route = el("input", {
    type: "text",
    value: duty.route || "",
    placeholder: "GIG-EZE-GIG",
    attrs: { "aria-label": "Ordered route" }
  });
  const category = el(
    "select",
    { attrs: { "aria-label": "Duty category" } },
    CATEGORY_OPTIONS.map((option) =>
      el("option", { value: option.value, selected: option.value === duty.category }, option.label)
    )
  );
  fields.append(
    el("label", {}, "Start date", start),
    el("label", {}, "End date", end),
    el("label", {}, "Duty code", code),
    el("label", {}, "Route", route),
    el("label", {}, "Category", category)
  );
  row.appendChild(fields);
  const actions = el("div", { class: "action-row" });
  const save = el(
    "button",
    { class: "button secondary small", type: "button" },
    "Save corrections"
  );
  save.addEventListener("click", async () => {
    save.disabled = true;
    try {
      await api.put(`/api/my-roster/duties/${duty.id}`, {
        start_date: start.value || null,
        end_date: end.value || null,
        duty_code: code.value.trim(),
        route: route.value.trim(),
        category: category.value
      });
      toast("Roster duty corrected.");
      window.dispatchEvent(new CustomEvent("roster-selection-changed"));
      refreshRoster();
    } catch (error) {
      toast(errorText(error), "error");
    } finally {
      save.disabled = false;
    }
  });
  actions.appendChild(save);
  if (duty.uncertain) actions.appendChild(badge("Needs review", "possible"));
  if (duty.yearInferred) actions.appendChild(badge("Year inferred", "possible"));
  row.appendChild(actions);
  const reasons =
    duty.evidence?.uncertainReasons ||
    (Array.isArray(duty.evidence?.evidence?.uncertainReasons) ? duty.evidence.evidence.uncertainReasons : []);
  if (duty.uncertain && reasons.length) {
    row.appendChild(el("p", { class: "warning-line", text: reasons.join("; ") }));
  }
  if (!duty.startDate) {
    row.appendChild(el("p", { class: "warning-line", text: "No defensible date is visible. Set the date before relying on a fit." }));
  }
  return row;
}

function statusLabel(status) {
  return String(status || "unknown").replaceAll("_", " ");
}

function ul(className, items) {
  const list = el("ul", { class: className });
  for (const item of items) list.appendChild(el("li", { text: item }));
  return list;
}
