import { api } from "./api.js";
import {
  badge,
  clear,
  el,
  errorText,
  formatDateRange,
  formatWantedDates,
  matchBadge,
  relativeTime,
  selectOptions,
  setFormError,
  toast
} from "./ui.js";

let offers = [];
let initialized = false;
let editingOfferId = null;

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

export function initMarket() {
  if (initialized) return;
  initialized = true;
  const refresh = document.getElementById("refreshMarket");
  refresh.addEventListener("click", () => refreshMarket(true));
  for (const id of ["filterDateFrom", "filterDateTo", "filterDestination", "filterStatus", "filterMatch", "filterCompensation", "filterContinent", "filterSort"]) {
    document.getElementById(id).addEventListener("input", render);
    document.getElementById(id).addEventListener("change", render);
  }
  document.getElementById("resetMarketFilters").addEventListener("click", resetMarketFilters);
  refreshMarket();
}

export async function refreshMarket(showToast = false) {
  if (editingOfferId) return;
  const list = document.getElementById("marketList");
  try {
    const data = await api.get("/api/market");
    if (editingOfferId) return;
    offers = data.offers || [];
    render();
    if (showToast) toast(`Market refreshed: ${offers.length} open offer${offers.length === 1 ? "" : "s"}.`);
  } catch (error) {
    clear(list);
    list.appendChild(el("div", { class: "empty-state", text: errorText(error) }));
    if (showToast) toast(errorText(error), "error");
  }
}

function parseMarketDate(value) {
  const text = String(value || "").trim();
  if (!text) return { iso: null, error: null };
  const match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return { iso: null, error: "Use DD/MM/YYYY for the dates." };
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

function dateRangeValues() {
  const from = parseMarketDate(document.getElementById("filterDateFrom").value);
  const to = parseMarketDate(document.getElementById("filterDateTo").value);
  if (from.error || to.error) {
    return { from: null, to: null, error: from.error || to.error };
  }
  if (from.iso && to.iso && from.iso > to.iso) {
    return { from: null, to: null, error: "The start date is after the end date." };
  }
  return { from: from.iso, to: to.iso, error: "" };
}

function resetMarketFilters() {
  document.getElementById("filterDateFrom").value = "";
  document.getElementById("filterDateTo").value = "";
  document.getElementById("filterDestination").value = "";
  document.getElementById("filterStatus").value = "active";
  document.getElementById("filterMatch").value = "";
  document.getElementById("filterCompensation").checked = false;
  document.getElementById("filterContinent").value = "";
  document.getElementById("filterSort").value = "fresh";
  render();
}

function filtered(range = dateRangeValues()) {
  if (range.error) return [];
  const destination = document.getElementById("filterDestination").value.trim().toUpperCase();
  const continent = document.getElementById("filterContinent").value;
  const status = document.getElementById("filterStatus").value;
  const match = document.getElementById("filterMatch").value;
  const compensationOnly = document.getElementById("filterCompensation").checked;
  const now = Date.now();
  return offers.filter((offer) => {
    if (range.from && range.to) {
      if (!offer.startDate || !offer.endDate) return false;
      if (offer.startDate < range.from || offer.endDate > range.to) return false;
    } else if (range.from) {
      if (offer.startDate !== range.from) return false;
    } else if (range.to) {
      if (offer.endDate !== range.to) return false;
    }
    if (destination && !offer.routeCodes?.includes(destination) && !offer.route?.includes(destination)) {
      return false;
    }
    if (continent && (offer.continent || "Unknown") !== continent) return false;
    if (status === "recent" && now - new Date(offer.freshness).getTime() > 86_400_000) return false;
    if (match && offer.match?.verdict !== match) return false;
    if (compensationOnly && !offer.compensation) return false;
    return true;
  });
}

function sortVisible(list) {
  const sort = document.getElementById("filterSort").value;
  const ordered = [...list];
  if (sort === "date-asc") {
    ordered.sort(
      (a, b) =>
        String(a.startDate || "9999-12-31").localeCompare(String(b.startDate || "9999-12-31")) ||
        a.offerId - b.offerId
    );
  } else if (sort === "date-desc") {
    ordered.sort(
      (a, b) =>
        String(b.startDate || "0000-01-01").localeCompare(String(a.startDate || "0000-01-01")) ||
        a.offerId - b.offerId
    );
  }
  return ordered;
}

function render() {
  const list = document.getElementById("marketList");
  const summary = document.getElementById("marketSummary");
  const dateError = document.getElementById("marketDateError");
  clear(list);
  const range = dateRangeValues();
  dateError.textContent = range.error || "";
  const visible = filtered(range);
  if (range.error) {
    summary.textContent = "Check the date range.";
  } else if (!offers.length) {
    summary.textContent = "";
  } else {
    summary.textContent = `${visible.length} of ${offers.length} open offer${
      offers.length === 1 ? "" : "s"
    } shown.`;
  }
  if (!visible.length) {
    const empty = el(
      "div",
      { class: "empty-state" },
      el("strong", {
        text: range.error
          ? "Check the date range."
          : !offers.length
            ? "No open offers right now."
            : "No offers match these filters."
      }),
      el("p", {
        text: range.error
          ? range.error
          : !offers.length
            ? "New group offers are processed automatically and appear here when approved. You do not need to refresh."
            : "Try a different date, continent, or destination, or clear one of the filters."
      })
    );
    if (offers.length || range.error) {
      const clear = el("button", { class: "button ghost small", type: "button" }, "Reset filters");
      clear.addEventListener("click", resetMarketFilters);
      empty.appendChild(clear);
    } else {
      const refresh = el("button", { class: "button ghost small", type: "button" }, "Refresh now");
      refresh.addEventListener("click", () => refreshMarket(true));
      empty.appendChild(refresh);
    }
    list.appendChild(empty);
    return;
  }
  for (const offer of sortVisible(visible)) list.appendChild(offerCard(offer));
}

function offerCard(offer) {
  const card = el("article", {
    class: "offer-card",
    dataset: { offerId: String(offer.offerId) },
    attrs: { "aria-labelledby": `offer-${offer.offerId}-title` }
  });
  const titleId = `offer-${offer.offerId}-title`;
  const dutyTitle = offer.dutyCode
    ? offer.dutyCode
    : offer.category === "off"
      ? "OFF"
      : offer.category === "training"
        ? "TRAINING"
        : offer.route || "Duty needs review";
  const top = el(
    "div",
    { class: "offer-topline" },
    el(
      "div",
      { class: "offer-duty" },
      el("span", { id: titleId, class: offer.dutyCode ? "duty-code" : "route", text: dutyTitle }),
      offer.route && offer.dutyCode ? el("span", { class: "route", text: offer.route }) : null
    ),
    offer.continent ? el("span", { class: "continent-chip", text: offer.continent }) : null
  );
  card.appendChild(top);
  card.appendChild(
    el(
      "div",
      { class: "offer-status-row" },
      el(
        "div",
        { class: "offer-date" },
        el("span", { text: formatDateRange(offer.startDate, offer.endDate) })
      ),
      el(
        "div",
        { class: "action-row" },
        offer.expiresSoon
          ? (() => {
              const pill = badge("Expires soon", "expiring");
              pill.title = "This duty starts within 48 hours. The offer is removed 24 hours before the duty, using Dubai time.";
              return pill;
            })()
          : null,
        matchBadge(offer.match?.verdict)
      )
    )
  );
  const meta = el("div", { class: "offer-meta" });
  if (offer.compensation) {
    meta.appendChild(el("div", { class: "action-row" }, badge("💰 Compensation offered", "compensation")));
  }
  if (offer.posterNote) {
    meta.appendChild(el("div", {}, el("strong", { text: "Poster note: " }), el("span", { text: offer.posterNote })));
  }
  const wantBits = [];
  if (offer.wantedText) wantBits.push(offer.wantedText);
  const wantedDates = formatWantedDates(offer.wantedDates);
  if (wantedDates) wantBits.push(wantedDates);
  if (offer.wantedRoutes?.length) {
    const joined = offer.wantedRoutes.join(" or ");
    if (!offer.wantedText || !offer.wantedText.toUpperCase().includes(joined.toUpperCase())) {
      wantBits.push(joined);
    }
  }
  meta.appendChild(
    el(
      "div",
      {},
      el("strong", { text: "Wanted: " }),
      el("span", { text: wantBits.filter(Boolean).join(" · ") || "Not stated" })
    )
  );
  if (offer.conditionsText) {
    meta.appendChild(el("div", {}, el("strong", { text: "Conditions: " }), el("span", { text: offer.conditionsText })));
  }
  meta.appendChild(
    el(
      "div",
      {},
      el("strong", { text: "Staff ID: " }),
      el("span", { text: offer.staffIdMasked || "Not shown" }),
      offer.staffIdVisible
        ? null
        : el("span", {
            class: "fine-print",
            text: "  Masked. Referral verification required."
          })
    )
  );
  card.appendChild(meta);

  const match = offer.match || {};
  const matchBox = el("div", { class: "match-box" });
  matchBox.appendChild(
    el(
      "div",
      { class: "action-row" },
      fitChip("Date fit", match.dateFit, match.dateFitStatus),
      fitChip("Requested duty", match.reciprocalFit, match.reciprocalFitStatus)
    )
  );
  matchBox.appendChild(el("div", { class: "reason", text: match.reason || "No explanation." }));
  matchBox.appendChild(
    el("div", {
      class: "fine-print",
      text:
        "Date fit uses your known roster after removing your selected outgoing duty. Requested duty checks the poster's stated dates and route. Unknown days are not treated as free."
    })
  );
  matchBox.appendChild(el("div", { class: "fine-print", text: offer.matchDisclaimer }));
  card.appendChild(matchBox);
  const footer = el(
    "div",
    { class: "offer-footer" },
    el("span", { text: `Updated ${relativeTime(offer.freshness)}` }),
    el("span", { text: `Offer #${offer.offerId}` }),
    offer.attributionStatus === "provisional"
      ? el("span", { class: "warning-line", text: "Staff ID not yet verified" })
      : null
  );
  if (window.__swapUser?.role === "admin") {
    footer.appendChild(
      el(
        "button",
        {
          class: "button ghost small",
          type: "button",
          onclick: () => openOfferEditor(card, offer)
        },
        "Edit offer"
      )
    );
  }
  card.appendChild(footer);
  return card;
}

function fitChip(label, fit, status) {
  if (fit) return badge(`${label}: fit`, "fit");
  if (status === "conflict") return badge(`${label}: conflict`, "conflict");
  return label === "Date fit"
    ? badge("Date fit: check roster", "possible")
    : badge("Requested duty: check details", "possible");
}

async function openOfferEditor(card, offer) {
  editingOfferId = offer.offerId;
  try {
    const data = await api.get(`/api/admin/offers/${offer.offerId}`);
    const detail = data.offer;
    const targetCard =
      document.querySelector(`.offer-card[data-offer-id="${offer.offerId}"]`) || card;
    const existing = targetCard.querySelector(".offer-edit-form");
    if (existing) existing.remove();
    const form = el("form", { class: "offer-edit-form stack" });
    const start = el("input", { type: "date", value: detail.startDate || "", attrs: { "aria-label": "Start date" } });
    const end = el("input", { type: "date", value: detail.endDate || "", attrs: { "aria-label": "End date" } });
    const code = el("input", { type: "text", inputmode: "numeric", maxlength: "4", value: detail.dutyCode || "", attrs: { "aria-label": "Duty code" } });
    const route = el("input", { type: "text", value: detail.route || "", attrs: { "aria-label": "Ordered route" } });
    const category = el(
      "select",
      { attrs: { "aria-label": "Category" } },
      selectOptions(CATEGORY_OPTIONS, detail.category)
    );
    const staffId = el("input", { type: "text", inputmode: "numeric", maxlength: "6", value: detail.staffId || "", attrs: { "aria-label": "Staff ID" } });
    const wanted = el("textarea", { rows: "2", value: detail.wantedText || "", attrs: { "aria-label": "Wanted text" } });
    const conditions = el("textarea", { rows: "2", value: detail.conditionsText || "", attrs: { "aria-label": "Conditions" } });
    const fieldGrid = el("div", { class: "field-grid" });
    fieldGrid.append(
      el("label", {}, "Start", start),
      el("label", {}, "End", end),
      el("label", {}, "Code", code),
      el("label", {}, "Route", route),
      el("label", {}, "Category", category),
      el("label", {}, "Staff ID", staffId)
    );
    form.appendChild(fieldGrid);
    form.appendChild(el("label", {}, "Wanted text", wanted));
    form.appendChild(el("label", {}, "Conditions", conditions));
    const errorNode = el("p", { class: "form-error" });
    form.appendChild(errorNode);
    const actions = el("div", { class: "action-row" });
    actions.appendChild(el("button", { class: "button primary small", type: "submit" }, "Save for everyone"));
    actions.appendChild(
      el(
        "button",
        {
          class: "button ghost small",
          type: "button",
          onclick: () => {
            editingOfferId = null;
            form.remove();
          }
        },
        "Cancel"
      )
    );
    form.appendChild(actions);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const save = event.currentTarget.querySelector("button[type='submit']");
      save.disabled = true;
      setFormError(errorNode, null);
      try {
        await api.put(`/api/admin/offers/${offer.offerId}`, {
          start_date: start.value || null,
          end_date: end.value || null,
          duty_code: code.value.trim(),
          route: route.value.trim(),
          category: category.value,
          staffId: staffId.value.trim(),
          wantedText: wanted.value,
          conditionsText: conditions.value
        });
        editingOfferId = null;
        toast("Offer saved for everyone.");
        await refreshMarket();
      } catch (error) {
        setFormError(errorNode, error);
      } finally {
        save.disabled = false;
      }
    });
    targetCard.appendChild(form);
    form.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (error) {
    editingOfferId = null;
    toast(errorText(error), "error");
  }
}
