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
  toast
} from "./ui.js";

let offers = [];
let initialized = false;

export function initMarket() {
  if (initialized) return;
  initialized = true;
  const refresh = document.getElementById("refreshMarket");
  refresh.addEventListener("click", () => refreshMarket(true));
  for (const id of ["filterDate", "filterDestination", "filterStatus", "filterMatch", "filterCompensation"]) {
    document.getElementById(id).addEventListener("input", render);
    document.getElementById(id).addEventListener("change", render);
  }
  refreshMarket();
}

export async function refreshMarket(showToast = false) {
  const list = document.getElementById("marketList");
  try {
    const data = await api.get("/api/market");
    offers = data.offers || [];
    render();
    if (showToast) toast(`Market refreshed: ${offers.length} open offer${offers.length === 1 ? "" : "s"}.`);
  } catch (error) {
    clear(list);
    list.appendChild(el("div", { class: "empty-state", text: errorText(error) }));
    if (showToast) toast(errorText(error), "error");
  }
}

function filtered() {
  const date = document.getElementById("filterDate").value;
  const destination = document.getElementById("filterDestination").value.trim().toUpperCase();
  const status = document.getElementById("filterStatus").value;
  const match = document.getElementById("filterMatch").value;
  const compensationOnly = document.getElementById("filterCompensation").checked;
  const now = Date.now();
  return offers.filter((offer) => {
    if (date && !(offer.startDate && offer.endDate && date >= offer.startDate && date <= offer.endDate)) {
      return false;
    }
    if (destination && !offer.routeCodes?.includes(destination) && !offer.route?.includes(destination)) {
      return false;
    }
    if (status === "recent" && now - new Date(offer.freshness).getTime() > 86_400_000) return false;
    if (match && offer.match?.verdict !== match) return false;
    if (compensationOnly && !offer.compensation) return false;
    return true;
  });
}

function render() {
  const list = document.getElementById("marketList");
  const summary = document.getElementById("marketSummary");
  clear(list);
  const visible = filtered();
  summary.textContent = `${visible.length} of ${offers.length} open offer${offers.length === 1 ? "" : "s"} shown.`;
  if (!visible.length) {
    list.appendChild(
      el(
        "div",
        { class: "empty-state" },
        el("strong", { text: "No offers match these filters." }),
        el("p", {
          text:
            "Offers remain hidden until an operator approves them. Missing information is deliberately shown as uncertain rather than guessed."
        })
      )
    );
    return;
  }
  for (const offer of visible) list.appendChild(offerCard(offer));
}

function offerCard(offer) {
  const card = el("article", { class: "offer-card", attrs: { "aria-labelledby": `offer-${offer.offerId}-title` } });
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
    matchBadge(offer.match?.verdict)
  );
  card.appendChild(top);
  card.appendChild(
    el(
      "div",
      { class: "offer-date" },
      el("span", { text: formatDateRange(offer.startDate, offer.endDate) }),
      offer.yearInferred ? el("span", { class: "badge neutral", text: "Year inferred" }) : null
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
      el("span", {
        class: "fine-print",
        text: offer.staffIdVisible ? "  Visible to referral-verified crew" : "  Masked — referral verification required"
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
  matchBox.appendChild(el("div", { class: "reason", text: match.reason || "No match reason available." }));
  matchBox.appendChild(
    el("div", {
      class: "fine-print",
      text:
        "Date fit uses your known roster after removing your selected outgoing duty. Requested duty checks the poster's stated dates and route. Unknown days are not treated as free."
    })
  );
  matchBox.appendChild(el("div", { class: "fine-print", text: offer.matchDisclaimer }));
  card.appendChild(matchBox);
  card.appendChild(
    el(
      "div",
      { class: "offer-footer" },
      el("span", { text: `Updated ${relativeTime(offer.freshness)}` }),
      el("span", { text: `Offer #${offer.offerId}` }),
      offer.attributionStatus === "provisional"
        ? el("span", { class: "warning-line", text: "Attribution provisional" })
        : null
    )
  );
  return card;
}

function fitChip(label, fit, status) {
  if (fit) return badge(`${label}: fit`, "fit");
  if (status === "conflict") return badge(`${label}: conflict`, "conflict");
  return badge(`${label}: not confirmed`, "possible");
}
