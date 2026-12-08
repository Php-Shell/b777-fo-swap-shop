import { api } from "./api.js";
import { enhanceDatePicker } from "./datepicker.js";
import { applyRouteMask } from "./inputMasks.js";
import {
  badge,
  clear,
  drawCrop,
  el,
  errorText,
  formatDateRange,
  formatDateTime,
  overlayBox,
  relativeTime,
  selectOptions,
  toast
} from "./ui.js";

let initialized = false;
let loading = false;
let queueTimer = null;
let reviewDirty = false;
let reviewDirtyAt = 0;
const CATEGORY_OPTIONS = [
  { value: "flight", label: "Flight" },
  { value: "off", label: "Off" },
  { value: "training", label: "Training" },
  { value: "office", label: "Office" },
  { value: "sim", label: "SIM" },
  { value: "sby", label: "SBY" },
  { value: "other", label: "Other duty" },
  { value: "unknown", label: "Unknown" }
];

export function initReview() {
  if (initialized) return;
  initialized = true;
  document.getElementById("refreshAdmin").addEventListener("click", () => refreshReview(true));
  document.getElementById("undoLastActionButton").addEventListener("click", async () => {
    try {
      const result = await api.post("/api/admin/undo-last", {});
      reviewDirty = false;
      toast(`Reverted last action: ${result.action}.`);
      refreshReview();
    } catch (error) {
      toast(errorText(error), "error");
    }
  });
  const list = document.getElementById("reviewList");
  const markDirty = () => {
    reviewDirty = true;
    reviewDirtyAt = Date.now();
  };
  list.addEventListener("input", markDirty, true);
  list.addEventListener("change", markDirty, true);
  refreshReview();
  queueTimer = setInterval(() => {
    const view = document.getElementById("view-review");
    if (view && !view.hidden) refreshQueueStatus();
  }, 4000);
}

async function refreshQueueStatus() {
  try {
    const data = await api.get("/api/admin/queue-status");
    updateQueueStatus(data.queue);
  } catch {
    updateQueueStatus({ status: "unavailable" });
  }
}

function updateQueueStatus(queue = {}) {
  const box = document.getElementById("queueStatusBox");
  const dot = document.getElementById("queueStatusDot");
  const label = document.getElementById("queueStatusLabel");
  const progress = document.getElementById("queueStatusProgress");
  const bar = document.getElementById("queueProgressBar");
  const breakdown = document.getElementById("queueStatusBreakdown");
  if (!box || !dot || !label || !progress || !bar || !breakdown) return;
  const status = queue.status || "idle";
  const labels = {
    idle: "Not started",
    queued: "Queued",
    working: "Working",
    done: "Done",
    issues: "Completed with errors",
    unavailable: "Backend unavailable. Retrying."
  };
  box.dataset.status = status;
  dot.className = `status-dot ${status}`;
  label.textContent = labels[status] || "Working";
  const total = Number(queue.total || 0);
  const processed = Number(queue.processed || 0);
  progress.textContent = `${processed} / ${total}`;
  bar.style.width = `${Math.max(0, Math.min(100, Number(queue.progress || 0)))}%`;
  if (status === "unavailable") {
    breakdown.textContent = "The backend is restarting or unavailable. Current cards stay on screen.";
    return;
  }
  if (!total) {
    breakdown.textContent = "No OCR jobs in the last 6 hours.";
    return;
  }
  breakdown.textContent = `${queue.pending || 0} waiting · ${queue.running || 0} processing · ${queue.done || 0} completed · ${queue.failed || 0} failed (last ${queue.windowHours || 6}h)`;
}

function isEditingReview() {
  const active = document.activeElement;
  return Boolean(
    active &&
      active.closest &&
      active.closest("#reviewList") &&
      ["INPUT", "SELECT", "TEXTAREA"].includes(active.tagName)
  );
}

export async function refreshReview(showToast = false) {
  if (loading) return;
  if (isEditingReview()) return;
  if (reviewDirty && Date.now() - reviewDirtyAt < 120_000) return;
  loading = true;
  try {
    const data = await api.get("/api/admin/review");
    renderReview(data);
    if (showToast) toast("Review queue refreshed.");
  } catch (error) {
    updateQueueStatus({ status: "unavailable" });
    const list = document.getElementById("reviewList");
    if (!list.children.length) {
      clear(list);
      list.appendChild(el("div", { class: "empty-state", text: errorText(error) }));
    }
  } finally {
    loading = false;
  }
}

function renderReview(data) {
  const list = document.getElementById("reviewList");
  clear(list);
  const offers = data.offers || [];
  const sources = data.sources || [];
  const queue = data.queue || { status: "idle" };
  updateQueueStatus(queue);
  const undoButton = document.getElementById("undoLastActionButton");
  undoButton.hidden = !data.undo;
  if (data.undo) undoButton.textContent = `Revert last action (${data.undo.action})`;
  document.getElementById("reviewCount").textContent = String(offers.length + sources.length);
  if (!offers.length && !sources.length) {
    const working = Number(queue.pending || 0) + Number(queue.running || 0) > 0;
    list.appendChild(
      el(
        "div",
        { class: "empty-state" },
        el("strong", {
          text: working
            ? `Processing ${queue.processed || 0} of ${queue.total || 0}.`
            : "Review queue is clear."
        }),
        el("p", {
          text: working
            ? "OCR/parsing is running. Review cards will appear as each source completes."
            : "New uploads and WhatsApp items will appear after local OCR completes."
        })
      )
    );
    return;
  }
  for (const offer of offers) list.appendChild(reviewOfferCard(offer));
  for (const source of sources) list.appendChild(reviewSourceCard(source));
}

function formatDateField(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ""))) return "";
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

function parseDateField(value) {
  const text = String(value || "").trim();
  if (!text) return { iso: null, error: null };
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (!match) return { iso: null, error: "Use DD/MM/YYYY dates." };
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return { iso: null, error: "That date is invalid. Use DD/MM/YYYY." };
  }
  return {
    iso: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    error: null
  };
}

function reviewOfferCard(offer) {
  const card = el("article", {
    class: "review-card",
    dataset: {
      sourceId: String(offer.sourceId || offer.source?.id || ""),
      offerId: String(offer.offerId)
    }
  });
  const grid = el("div", { class: "review-grid" });
  const visual = el("div", { class: "review-visual" });
  const frame = el("div", { class: "image-frame" });
  if (offer.source.imageUrl) {
    const image = el("img", {
      src: offer.source.imageUrl,
      alt: "Roster source for operator review",
      loading: "lazy"
    });
    frame.appendChild(image);
    overlayBox(frame, image, offer.duty.bbox, offer.source.mediaWidth, offer.source.mediaHeight);
    const canvas = el("canvas", { class: "crop-canvas", attrs: { "aria-label": "Crop of highlighted duty" } });
    visual.appendChild(frame);
    visual.appendChild(canvas);
    drawCrop(image, canvas, offer.duty.bbox, offer.source.mediaWidth, offer.source.mediaHeight);
  } else {
    frame.appendChild(el("p", { class: "empty-state", text: "Source image unavailable or removed by retention." }));
    visual.appendChild(frame);
  }
  visual.appendChild(
    el(
      "div",
      { class: "action-row" },
      badge(offer.status.replaceAll("_", " "), offer.status === "pending" ? "possible" : "neutral"),
      badge(offer.intent, "neutral"),
      offer.staff ? badge(`Staff ${offer.staff.value}`, "neutral") : badge("No staff ID", "possible"),
      offer.attributionStatus === "conflicting" ? badge("Attribution conflict", "conflict") : null,
      offer.compensation ? badge("💰 Compensation offered", "compensation") : null,
      offer.duty?.safetyPilot ? badge("Safety pilot", "possible") : null
    )
  );
  grid.appendChild(visual);

  const fields = el("div", { class: "review-fields" });
  fields.appendChild(
    el(
      "div",
      { class: "offer-duty" },
      el("span", { class: offer.duty.dutyCode ? "duty-code" : "route", text: offer.duty.dutyCode || offer.duty.category }),
      el("span", { class: "route", text: offer.duty.route || "" })
    )
  );
  fields.appendChild(
    el("div", { class: "offer-date", text: formatDateRange(offer.duty.startDate, offer.duty.endDate) })
  );
  if (offer.source.caption) {
    fields.appendChild(el("div", { class: "caption-box", text: offer.source.caption }));
  }
  if (offer.source.warnings?.length || offer.blockedReason) {
    const warnings = el("ul", { class: "warning-list" });
    for (const warning of offer.source.warnings || []) warnings.appendChild(el("li", { text: warning }));
    if (offer.blockedReason) warnings.appendChild(el("li", { text: offer.blockedReason }));
    fields.appendChild(warnings);
  }

  const form = el("form", { class: "stack" });
  const start = el("input", {
    type: "text",
    value: formatDateField(offer.duty.startDate),
    attrs: {
      "aria-label": "Start date",
      "data-date-picker": "",
      "data-date-range": "review-edit",
      "data-date-role": "from"
    }
  });
  const end = el("input", {
    type: "text",
    value: formatDateField(offer.duty.endDate),
    attrs: {
      "aria-label": "End date",
      "data-date-picker": "",
      "data-date-range": "review-edit",
      "data-date-role": "to"
    }
  });
  const code = el("input", {
    type: "text",
    maxlength: "8",
    value: offer.duty.dutyCode || "",
    placeholder: "e.g. 81451 or 508-A",
    attrs: { "aria-label": "Duty code as text" }
  });
  const route = el("input", {
    type: "text",
    value: offer.duty.route || "",
    placeholder: "e.g. GIG-EZE-GIG",
    attrs: { "aria-label": "Ordered route" }
  });
  applyRouteMask(route);
  const category = el(
    "select",
    { attrs: { "aria-label": "Category" } },
    selectOptions(CATEGORY_OPTIONS, offer.duty.category)
  );
  const fieldGrid = el("div", {
    class: `field-grid ${offer.duty.uncertain || !offer.duty.startDate || offer.duty.yearInferred ? "uncertain-fields" : ""}`
  });
  fieldGrid.append(
    el("label", { class: "date-field" }, "Start", start),
    el("label", { class: "date-field" }, "End", end),
    el("label", {}, "Code", code),
    el("label", {}, "Route", route),
    el("label", {}, "Category", category)
  );
  form.appendChild(fieldGrid);
  if (offer.duty.uncertain || offer.duty.yearInferred || !offer.duty.startDate) {
    form.appendChild(
      el("p", {
        class: "warning-line",
        text: [
          offer.duty.uncertain ? "Extracted duty is marked uncertain." : null,
          offer.duty.yearInferred ? "The year came from the message date or the document. Check the date before publishing." : null,
          !offer.duty.startDate ? "No confirmed date range is visible." : null
        ]
          .filter(Boolean)
          .join(" ")
      })
    );
  }

  const staffInput = el("input", {
    type: "text",
    inputmode: "numeric",
    maxlength: "6",
    value: offer.staff?.value || "",
    placeholder: "Exactly six digits",
    attrs: { "aria-label": "Staff ID" }
  });
  form.appendChild(
    el(
      "div",
      { class: "field-grid" },
      el("label", {}, "Staff ID (admin)", staffInput),
      el(
        "label",
        {},
        "Attribution",
        el("input", { type: "text", value: offer.attributionStatus, disabled: true })
      )
    )
  );
  const wantedInput = el("textarea", {
    rows: "2",
    value: offer.wantedText || "",
    placeholder: "e.g. Looking for GIG or EZE 19–21 Dec",
    attrs: { "aria-label": "Wanted text" }
  });
  const conditionsInput = el("textarea", {
    rows: "2",
    value: offer.conditionsText || "",
    placeholder: "Optional conditions",
    attrs: { "aria-label": "Conditions" }
  });
  form.appendChild(
    el(
      "div",
      { class: "stack" },
      el("label", {}, "Wanted / what the poster is looking for", wantedInput),
      el("label", {}, "Conditions", conditionsInput)
    )
  );
  if (offer.staffCandidates?.length) {
    const candidates = offer.staffCandidates
      .map((candidate) => `${candidate.raw_value} (${candidate.origin}, ${candidate.status})`)
      .join("; ");
    form.appendChild(el("p", { class: "fine-print", text: `Staff candidates: ${candidates}` }));
  }

  const buttons = el("div", { class: "action-row" });
  const saveButton = el("button", { class: "button secondary small", type: "submit" }, "Save fields");
  buttons.appendChild(saveButton);
  const staffButton = el(
    "button",
    { class: "button secondary small", type: "button" },
    "Correct staff ID"
  );
  staffButton.addEventListener("click", async () => {
    try {
      await api.post(`/api/admin/offers/${offer.offerId}/staff-id`, { value: staffInput.value.trim() });
      toast("Staff ID corrected.");
      refreshReview();
    } catch (error) {
      toast(errorText(error), "error");
    }
  });
  buttons.appendChild(staffButton);
  buttons.appendChild(
    el(
      "button",
      {
        class: "button primary small",
        type: "button",
        onclick: async () => {
          try {
            await persistReviewEdits(offer, {
              start,
              end,
              code,
              route,
              category,
              staffInput,
              wantedInput,
              conditionsInput
            });
            await approveOffer(offer.offerId);
          } catch (error) {
            toast(errorText(error), "error");
          }
        }
      },
      "Approve to market"
    )
  );
  buttons.appendChild(
    el(
      "button",
      {
        class: "button danger small",
        type: "button",
        onclick: () => terminalOffer(offer.offerId, "withdraw", "Withdraw this offer?")
      },
      "Withdraw"
    )
  );
  buttons.appendChild(
    el(
      "button",
      {
        class: "button ghost small",
        type: "button",
        onclick: () => terminalOffer(offer.offerId, "reject", "Reject this offer?")
      },
      "Reject"
    )
  );
  const mergeButton = el("button", { class: "button ghost small", type: "button" }, "Merge");
  mergeButton.addEventListener("click", async () => {
    const target = window.prompt("Target offer ID to merge this offer into");
    if (!target) return;
    try {
      await api.post(`/api/admin/offers/${offer.offerId}/merge`, { targetOfferId: Number(target) });
      toast("Offer merged.");
      refreshReview();
    } catch (error) {
      toast(errorText(error), "error");
    }
  });
  buttons.appendChild(mergeButton);
  const splitButton = el("button", { class: "button ghost small", type: "button" }, "Split source duties");
  splitButton.addEventListener("click", () => splitSource(offer.source.id));
  buttons.appendChild(splitButton);
  if (offer.alternative) {
    buttons.appendChild(
      el(
        "button",
        {
          class: "button ghost small",
          type: "button",
          onclick: () => clearSourceReview(offer.sourceId)
        },
        "Clear post from review"
      )
    );
  }
  buttons.appendChild(
    el(
      "button",
      {
        class: "button danger small",
        type: "button",
        onclick: () => deleteSource(offer.sourceId || offer.source?.id)
      },
      "Delete source"
    )
  );
  form.appendChild(buttons);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await persistReviewEdits(offer, {
        start,
        end,
        code,
        route,
        category,
        staffInput,
        wantedInput,
        conditionsInput
      });
      reviewDirty = false;
      toast("Offer fields and staff number saved.");
      refreshReview();
    } catch (error) {
      toast(errorText(error), "error");
    }
  });
  fields.appendChild(form);
  enhanceDatePicker(start);
  enhanceDatePicker(end);

  if (offer.duties?.length > 1) {
    fields.appendChild(
      el("p", {
        class: "warning-line",
        text: `${offer.duties.length} parsed duties exist in this source. Use "Split source duties" to make them individually reviewable and correct any unknown labels.`
      })
    );
  }
  if (offer.wantedText || offer.wantedRoutes?.length || offer.conditionsText) {
    fields.appendChild(
      el(
        "div",
        { class: "match-box" },
        el("div", {}, el("strong", { text: "Poster wants: " }), el("span", { text: offer.wantedText || offer.wantedRoutes?.join(", ") || "Not parsed" })),
        offer.conditionsText
          ? el("div", {}, el("strong", { text: "Conditions: " }), el("span", { text: offer.conditionsText }))
          : null
      )
    );
  }
  fields.appendChild(
    el("p", {
      class: "fine-print",
      text: `Source ${offer.source.adapter} • ${formatDateTime(offer.source.occurredAt)} • updated ${relativeTime(offer.source.occurredAt)}`
    })
  );
  grid.appendChild(fields);
  card.appendChild(
    el(
      "div",
      { class: "review-ref" },
      el("strong", { text: `Offer #${offer.offerId}` }),
      el("span", { text: `Source #${offer.sourceId}` })
    )
  );
  card.appendChild(grid);
  return card;
}

function reviewSourceCard(source) {
  const card = el("article", { class: "review-card", dataset: { sourceId: String(source.sourceId) } });
  const grid = el("div", { class: "review-grid" });
  const visual = el("div", { class: "review-visual" });
  const frame = el("div", { class: "image-frame" });
  if (source.imageUrl) {
    const image = el("img", { src: source.imageUrl, alt: "Source needing review", loading: "lazy" });
    frame.appendChild(image);
    const canvas = el("canvas", { class: "crop-canvas" });
    visual.appendChild(frame);
    visual.appendChild(canvas);
    drawCrop(image, canvas, null, image.naturalWidth, image.naturalHeight);
  } else {
    visual.appendChild(el("p", { class: "empty-state", text: "No source image available." }));
  }
  visual.appendChild(
    el(
      "div",
      { class: "action-row" },
      badge(source.layout, "neutral"),
      badge(source.status.replaceAll("_", " "), "possible"),
      source.reviewReason ? badge(source.reviewReason.replaceAll("_", " "), "possible") : null
    )
  );
  grid.appendChild(visual);

  const fields = el("div", { class: "review-fields" });
  fields.appendChild(
    el("h4", {
      text: source.duties?.length ? "No offer was created." : "No duty fields were read."
    })
  );
  if (source.caption) fields.appendChild(el("div", { class: "caption-box", text: source.caption }));
  if (source.warnings?.length) {
    const list = el("ul", { class: "warning-list" });
    for (const warning of source.warnings) list.appendChild(el("li", { text: warning }));
    fields.appendChild(list);
  }
  fields.appendChild(
    el("p", {
      class: "fine-print",
      text: source.duties?.length
        ? "Select a duty below and promote it, or split all parsed duties into separate review offers."
        : "Create an editable offer and fill the fields from the image and message."
    })
  );
  if (!source.duties?.length) {
    fields.appendChild(
      el(
        "button",
        {
          class: "button secondary small",
          type: "button",
          onclick: async () => {
            try {
              const result = await api.post(`/api/admin/sources/${source.sourceId}/create-offer`, {});
              reviewDirty = false;
              toast("Editable offer created. Fill in the fields from the image and message.");
              await refreshReview();
              const card = document.querySelector(`.review-card[data-source-id="${source.sourceId}"]`);
              if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
              void result;
            } catch (error) {
              toast(errorText(error), "error");
            }
          }
        },
        "Create editable offer"
      )
    );
  }
  if (source.duties?.length) {
    const list = el("div", { class: "stack" });
    for (const duty of source.duties) {
      const hasOffer = Boolean(duty.offerId);
      const action = hasOffer
        ? el(
            "button",
            {
              class: "button ghost small",
              type: "button",
              onclick: () => openExistingOffer(duty.offerId, duty.offerStatus)
            },
            duty.offerStatus === "active" ? "Edit live offer" : "Open offer"
          )
        : el(
            "button",
            {
              class: "button secondary small",
              type: "button",
              onclick: () => promoteDuty(source.sourceId, duty.id)
            },
            "Promote this duty"
          );
      const item = el(
        "div",
        { class: "duty-row" },
        el(
          "div",
          { class: "offer-duty" },
          el("span", { class: duty.dutyCode ? "duty-code" : "route", text: duty.dutyCode || duty.category }),
          el("span", { class: "route", text: duty.route || "" })
        ),
        el("div", { text: formatDateRange(duty.startDate, duty.endDate) }),
        hasOffer ? badge(duty.offerStatus === "active" ? "Already live" : "Already in review", "neutral") : null,
        action
      );
      list.appendChild(item);
    }
    fields.appendChild(list);
    fields.appendChild(
      el(
        "button",
        {
          class: "button primary small",
          type: "button",
          onclick: () => splitSource(source.sourceId)
        },
        "Split all parsed duties"
      )
    );
  }
  fields.appendChild(
    el(
      "div",
      { class: "action-row" },
      source.status === "error"
        ? el(
            "button",
            {
              class: "button secondary small",
              type: "button",
              onclick: async () => {
                try {
                  await api.post(`/api/admin/sources/${source.sourceId}/requeue`, {});
                  toast("OCR retry queued.");
                  refreshReview();
                } catch (error) {
                  toast(errorText(error), "error");
                }
              }
            },
            "Retry OCR"
          )
        : null,
      el(
        "button",
        {
          class: "button ghost small",
          type: "button",
          onclick: () => clearSourceReview(source.sourceId)
        },
        "Clear from review"
      ),
      el(
        "button",
        {
          class: "button danger small",
          type: "button",
          onclick: () => deleteSource(source.sourceId)
        },
        "Delete source"
      )
    )
  );
  fields.appendChild(
    el("p", {
      class: "fine-print",
      text: `Source ${source.adapter} • ${formatDateTime(source.occurredAt)}`
    })
  );
  grid.appendChild(fields);
  card.appendChild(
    el("div", { class: "review-ref" }, el("strong", { text: `Source #${source.sourceId}` }))
  );
  card.appendChild(grid);
  return card;
}

async function persistReviewEdits(offer, fields) {
  const startDate = parseDateField(fields.start.value);
  const endDate = parseDateField(fields.end.value);
  if (startDate.error) throw new Error(startDate.error);
  if (endDate.error) throw new Error(endDate.error);
  await api.put(`/api/admin/offers/${offer.offerId}`, {
    start_date: startDate.iso,
    end_date: endDate.iso,
    duty_code: fields.code.value.trim(),
    route: fields.route.value.trim(),
    category: fields.category.value,
    staffId: fields.staffInput.value.trim(),
    wantedText: fields.wantedInput.value,
    conditionsText: fields.conditionsInput.value
  });
}

async function approveOffer(offerId) {
  await api.post(`/api/admin/offers/${offerId}/approve`, {});
  reviewDirty = false;
  toast("Offer approved and published to the market.");
  window.dispatchEvent(new CustomEvent("data-changed", { detail: { reason: "offer-approved" } }));
  refreshReview();
}

async function terminalOffer(offerId, action, _message) {
  try {
    await api.post(`/api/admin/offers/${offerId}/${action}`, {});
    reviewDirty = false;
    toast(`Offer ${action === "withdraw" ? "withdrawn" : "rejected"}.`);
    window.dispatchEvent(new CustomEvent("data-changed", { detail: { reason: `offer-${action}` } }));
    refreshReview();
  } catch (error) {
    toast(errorText(error), "error");
  }
}

async function deleteSource(sourceId) {
  if (!sourceId) {
    toast("Source ID is missing; refresh the review queue and try again.", "error");
    return;
  }
  try {
    await api.del(`/api/admin/sources/${sourceId}`);
    reviewDirty = false;
    for (const node of document.querySelectorAll(".review-card")) {
      if (node.dataset.sourceId === String(sourceId)) node.remove();
    }
    toast("Source removed.");
    await refreshReview();
  } catch (error) {
    toast(errorText(error), "error");
  }
}

async function splitSource(sourceId) {
  try {
    await api.post(`/api/admin/sources/${sourceId}/split`, {});
    reviewDirty = false;
    toast("Parsed duties split into review offers.");
    refreshReview();
  } catch (error) {
    toast(errorText(error), "error");
  }
}

async function clearSourceReview(sourceId) {
  if (!sourceId) return;
  try {
    const result = await api.post(`/api/admin/sources/${sourceId}/clear-review`, {});
    reviewDirty = false;
    toast(
      result?.withdrawn
        ? `Post cleared from review. ${result.withdrawn} unapproved alternative${
            result.withdrawn === 1 ? "" : "s"
          } withdrawn.`
        : "Post cleared from review."
    );
    await refreshReview();
  } catch (error) {
    toast(errorText(error), "error");
  }
}

function flashReviewOffer(offerId) {
  const card = document.querySelector(`.review-card[data-offer-id="${offerId}"]`);
  if (!card) return false;
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  card.classList.remove("is-flash");
  void card.offsetWidth;
  card.classList.add("is-flash");
  window.setTimeout(() => card.classList.remove("is-flash"), 1600);
  return true;
}

function openExistingOffer(offerId, offerStatus) {
  if (offerStatus === "active") {
    toast(`Offer #${offerId} is live. Opening it for editing.`);
    window.dispatchEvent(new CustomEvent("crewsouk:navigate", { detail: { view: "market" } }));
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent("crewsouk:open-offer", { detail: { offerId } }));
    }, 400);
    return;
  }
  if (flashReviewOffer(offerId)) {
    toast(`This duty is already in offer #${offerId}. Edit that offer instead.`);
    return;
  }
  toast(`This duty is already in offer #${offerId}. Refreshing review.`);
  refreshReview().then(() => {
    window.setTimeout(() => flashReviewOffer(offerId), 150);
  });
}

async function promoteDuty(sourceId, dutyId) {
  try {
    await api.post(`/api/admin/sources/${sourceId}/promote`, { dutyId });
    reviewDirty = false;
    toast("Duty promoted to a review offer.");
    refreshReview();
  } catch (error) {
    if (error.code === "duty_already_has_offer" && error.payload?.offerId) {
      openExistingOffer(error.payload.offerId, error.payload.offerStatus);
      return;
    }
    toast(errorText(error), "error");
  }
}
