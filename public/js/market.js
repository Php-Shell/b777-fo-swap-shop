import { api } from "./api.js";
import {
  badge,
  clear,
  el,
  errorText,
  formatDateRange,
  formatDateTime,
  formatWantedDates,
  matchBadge,
  relativeTime,
  selectOptions,
  setFormError,
  toast
} from "./ui.js";
import { enhanceDatePicker } from "./datepicker.js";
import { applyDestinationMask, applyRouteMask } from "./inputMasks.js";
import {
  animateCards,
  animateCompactIn,
  animateCompactOut,
  prefersReducedMotion
} from "./motion.js";
import { createDropdown } from "./dropdown.js";
import { setupAccordion } from "./accordion.js";
import { renderFreezeCard } from "./freeze.js";
import { createTimeRangeField } from "./timeRange.js";
import {
  getSavedSearch,
  markOfferOpened,
  marketStateChanged,
  saveSavedSearch
} from "./onboarding.js";
import { haptic } from "./haptics.js";
import { autoEnableNotifications } from "./push.js";
import {
  clearLockedMarket,
  isMarketLocked,
  renderLockedMarket,
  setMarketBillingState
} from "./billing.js";
import {
  buildOfferSharePreview,
  copyOfferText,
  downloadOfferImage,
  shareOfferImage
} from "./share.js";

let offers = [];
let watches = [];
let expiryTimer = null;
let marketLiveTimer = null;
let marketEventSource = null;
let initialized = false;
let editingOfferId = null;
let filtersBound = false;
let filtersBodyTimer = null;
let renderedCount = 0;
let knownOfferIds = new Set();
let marketLoadedOnce = false;
let marketWasLocked = false;
let orderedOffers = [];
let lastFilterSignature = "";
let marketProgress = null;
let marketObserver = null;
let appendingPage = false;
let compactDropdowns = null;

const COMPACT_MATCH_ITEMS = [
  { value: "", label: "Any match" },
  { value: "fit", label: "Perfect match" },
  { value: "possible", label: "Possible match" },
  { value: "conflict", label: "Conflict" }
];

const COMPACT_CONTINENT_ITEMS = [
  { value: "", label: "All continents" },
  { value: "Middle East", label: "Middle East" },
  { value: "Asia", label: "Asia" },
  { value: "Europe", label: "Europe" },
  { value: "Africa", label: "Africa" },
  { value: "Americas", label: "Americas" },
  { value: "Oceania", label: "Oceania" }
];

const COMPACT_SORT_ITEMS = [
  { value: "fresh", label: "Newly posted" },
  { value: "added", label: "Newly added" },
  { value: "date-asc", label: "Nearest duties" },
  { value: "date-desc", label: "Furthest duties" }
];

const COMPACT_TRIP_TYPE_ITEMS = [
  { value: "", label: "All trip types" },
  { value: "augmenting", label: "Augmenting" },
  { value: "deadheading", label: "Deadheading" },
  { value: "standard", label: "Standard" }
];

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
  applyDestinationMask(document.getElementById("filterDestination"));
  applyRouteMask(document.getElementById("watchRoute"));
  for (const id of ["filterDateFrom", "filterDateTo", "filterDestination", "filterStatus", "filterMatch", "filterCompensation", "filterSafetyPilot", "filterContinent", "filterTripType", "filterSort"]) {
    document.getElementById(id).addEventListener("input", render);
    document.getElementById(id).addEventListener("change", render);
  }
  document.getElementById("resetMarketFilters").addEventListener("click", resetMarketFilters);
  document.getElementById("watchlistForm").addEventListener("submit", addWatchFromForm);
  document.getElementById("watchlistForm").addEventListener("input", () => {
    setFormError(document.getElementById("watchError"), null);
  });
  document.getElementById("watchTelegramLink")?.addEventListener("click", (event) => {
    event.preventDefault();
    window.dispatchEvent(new CustomEvent("open-telegram-settings"));
  });
  document.getElementById("closeOfferDetail").addEventListener("click", closeOfferDetail);
  document.getElementById("offerDetailModal").addEventListener("click", (event) => {
    if (event.target.id === "offerDetailModal") closeOfferDetail();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !document.getElementById("offerDetailModal").hidden) {
      closeOfferDetail();
    }
  });
  initFilterPanel();
  initWatchlistAccordion();
  bindFilterBar();
  bindCompactFilters();
  initCompactFilterReveal();
  bindOnboardingEvents();
  loadWatchlist();
  renderMarketSkeleton();
  refreshMarket();
  if (!expiryTimer) {
    expiryTimer = window.setInterval(updateExpiryIndicators, 30_000);
  }
  startMarketLiveRefresh();
}

function startMarketLiveRefresh() {
  if (!marketLiveTimer) {
    marketLiveTimer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !editingOfferId) {
        void refreshMarket();
      }
    }, 8_000);
  }
  const refreshIfVisible = () => {
    if (document.visibilityState === "visible" && !editingOfferId) {
      void refreshMarket();
    }
  };
  document.addEventListener("visibilitychange", refreshIfVisible);
  window.addEventListener("focus", refreshIfVisible);
  window.addEventListener("online", refreshIfVisible);
  window.addEventListener("pageshow", refreshIfVisible);
  if (!marketEventSource && typeof window.EventSource === "function") {
    try {
      marketEventSource = new EventSource("/api/events");
      marketEventSource.addEventListener("update", (event) => {
        let data = null;
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }
        if (!data || data.type === "notification") return;
        if (
          data.type === "outdated_offers_expired" ||
          [
            "offer_created",
            "offer_approved",
            "offer_active",
            "offer_updated",
            "offer_staff_id_corrected",
            "offer_merged",
            "offer_repost_merged",
            "offer_promoted",
            "offer_merged_on_approval",
            "offer_created_manually",
            "late_staff_id_attached",
            "offer_withdrawn",
            "offer_expired",
            "offer_rejected"
          ].includes(data.type)
        ) {
          if (data.type === "offer_created" && data.payload?.status !== "active") return;
          void refreshMarket();
        }
      });
    } catch {
      marketEventSource = null;
    }
  }
}

function bindFilterBar() {
  document.getElementById("marketFilterClear")?.addEventListener("click", resetMarketFilters);
  document.getElementById("marketFilterChange")?.addEventListener("click", () => {
    setFiltersOpen(true);
    const input = document.getElementById(firstActiveFilterId());
    input?.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "center"
    });
    setTimeout(() => input?.focus(), 220);
  });
  document.getElementById("marketRememberSearch")?.addEventListener("click", () => {
    const snapshot = currentFilterSnapshot();
    saveSavedSearch(snapshot, activeFilterLabel(snapshot) || "offer");
    updateSavedSearchChip();
  });
}


function compactDateLabel(criteria = currentFilterControls()) {
  const from = parseMarketDate(criteria.dateFrom || "").iso;
  const to = parseMarketDate(criteria.dateTo || "").iso;
  if (from && to) return formatDateRange(from, to);
  if (from) return `From ${formatDateRange(from, from)}`;
  if (to) return `Until ${formatDateRange(to, to)}`;
  return "Dates";
}

function syncCompactFilters() {
  const criteria = currentFilterControls();
  const destination = document.getElementById("compactDestination");
  if (destination && destination.value.toUpperCase() !== criteria.destination) {
    destination.value = criteria.destination;
  }
  compactDropdowns?.match?.setValue(criteria.match);
  compactDropdowns?.continent?.setValue(criteria.continent);
  compactDropdowns?.sort?.setValue(criteria.sort);
  compactDropdowns?.tripType?.setValue(criteria.tripType);
  const label = document.getElementById("compactDatesLabel");
  if (label) label.textContent = compactDateLabel(criteria);
  const compactFrom = document.getElementById("compactDateFrom");
  if (compactFrom && compactFrom.value !== criteria.dateFrom) compactFrom.value = criteria.dateFrom;
  const compactTo = document.getElementById("compactDateTo");
  if (compactTo && compactTo.value !== criteria.dateTo) compactTo.value = criteria.dateTo;
}

function applyCompactDateRange() {
  const from = document.getElementById("compactDateFrom")?.value || "";
  const to = document.getElementById("compactDateTo")?.value || "";
  const mainFrom = document.getElementById("filterDateFrom");
  const mainTo = document.getElementById("filterDateTo");
  if (mainFrom) mainFrom.value = from;
  if (mainTo) mainTo.value = to;
  syncCompactFilters();
  render();
}

function closeCompactDatePopover() {
  const popover = document.getElementById("compactDatePopover");
  const button = document.getElementById("compactDatesButton");
  if (popover) popover.hidden = true;
  if (button) button.setAttribute("aria-expanded", "false");
}

let compactScrollTimer = null;
function scrollToFirstMarketResult() {
  if (compactScrollTimer) clearTimeout(compactScrollTimer);
  compactScrollTimer = setTimeout(() => {
    compactScrollTimer = null;
    const detailModal = document.getElementById("offerDetailModal");
    if (detailModal && !detailModal.hidden) return;
    const view = document.getElementById("view-market");
    if (view?.hidden) return;
    const list = document.getElementById("marketList");
    const firstCard = list?.querySelector(".offer-card");
    const target = firstCard || document.getElementById("marketResults");
    if (!target) return;
    target.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "center"
    });
  }, 140);
}

function bindCompactFilters() {
  const destination = document.getElementById("compactDestination");
  if (!destination) return;
  applyDestinationMask(destination);
  destination.addEventListener("input", () => {
    document.getElementById("filterDestination").value = destination.value.trim().toUpperCase();
    render();
    scrollToFirstMarketResult();
  });
  compactDropdowns = {
    match: createDropdown({
      root: document.querySelector('.compact-dd[data-dropdown="match"]'),
      items: COMPACT_MATCH_ITEMS,
      align: "left",
      value: currentFilterControls().match,
      onChange: (value) => {
        document.getElementById("filterMatch").value = value;
        render();
        scrollToFirstMarketResult();
      }
    }),
    continent: createDropdown({
      root: document.querySelector('.compact-dd[data-dropdown="continent"]'),
      items: COMPACT_CONTINENT_ITEMS,
      align: "center",
      value: currentFilterControls().continent,
      onChange: (value) => {
        document.getElementById("filterContinent").value = value;
        render();
        scrollToFirstMarketResult();
      }
    }),
    sort: createDropdown({
      root: document.querySelector('.compact-dd[data-dropdown="sort"]'),
      items: COMPACT_SORT_ITEMS,
      align: "right",
      value: currentFilterControls().sort,
      onChange: (value) => {
        document.getElementById("filterSort").value = value;
        render();
        scrollToFirstMarketResult();
      }
    }),
    tripType: createDropdown({
      root: document.querySelector('.compact-dd[data-dropdown="tripType"]'),
      items: COMPACT_TRIP_TYPE_ITEMS,
      align: "center",
      value: currentFilterControls().tripType,
      onChange: (value) => {
        document.getElementById("filterTripType").value = value;
        render();
        scrollToFirstMarketResult();
      }
    })
  };
  const datesButton = document.getElementById("compactDatesButton");
  const popover = document.getElementById("compactDatePopover");
  datesButton?.addEventListener("click", (event) => {
    event.stopPropagation();
    const open = popover?.hidden !== false;
    if (popover) popover.hidden = !open;
    datesButton.setAttribute("aria-expanded", String(open));
    if (open) syncCompactFilters();
  });
  document.getElementById("compactDateFrom")?.addEventListener("change", applyCompactDateRange);
  document.getElementById("compactDateTo")?.addEventListener("change", applyCompactDateRange);
  document.getElementById("compactDatesClear")?.addEventListener("click", (event) => {
    event.preventDefault();
    const from = document.getElementById("compactDateFrom");
    const to = document.getElementById("compactDateTo");
    if (from) from.value = "";
    if (to) to.value = "";
    applyCompactDateRange();
  });
  document.getElementById("compactDatesDone")?.addEventListener("click", () => {
    closeCompactDatePopover();
    scrollToFirstMarketResult();
  });
  document.getElementById("compactMore")?.addEventListener("click", () => {
    setFiltersOpen(true);
    filtersPanel()?.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "start"
    });
  });
  document.addEventListener("click", (event) => {
    if (!popover || popover.hidden) return;
    if (popover.contains(event.target) || datesButton?.contains(event.target)) return;
    if (event.target.closest?.(".date-picker-popover")) return;
    closeCompactDatePopover();
  });
  syncCompactFilters();
}

function initCompactFilterReveal() {
  const bar = document.getElementById("marketCompactFilters");
  const panel = filtersPanel();
  const view = document.getElementById("view-market");
  if (!bar || !panel) return;
  let revealed = false;
  const show = () => {
    if (revealed) return;
    revealed = true;
    bar.classList.add("is-compact-visible");
    animateCompactIn(bar);
  };
  const hide = () => {
    if (!revealed) return;
    revealed = false;
    closeCompactDatePopover();
    compactDropdowns?.match?.close();
    compactDropdowns?.continent?.close();
    compactDropdowns?.sort?.close();
    compactDropdowns?.tripType?.close();
    animateCompactOut(bar, () => {
      if (!revealed) bar.classList.remove("is-compact-visible");
    });
  };
  if (!("IntersectionObserver" in window)) {
    show();
    return;
  }
  const observer = new IntersectionObserver(
    ([entry]) => {
      const onMarket = !view || !view.hidden;
      if (!entry.isIntersecting && window.scrollY > 0 && onMarket) show();
      else hide();
    },
    { threshold: 0 }
  );
  observer.observe(panel);
}

function bindOnboardingEvents() {
  window.addEventListener("crewsouk:focus-market-filter", (event) => {
    const target =
      event.detail?.target === "destination" ? "filterDestination" : "filterDateFrom";
    const input = document.getElementById(target);
    if (!input) return;
    setFiltersOpen(true);
    input.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "center"
    });
    setTimeout(() => input.focus(), 220);
  });
  window.addEventListener("crewsouk:clear-market-filters", () => resetMarketFilters());
  window.addEventListener("crewsouk:apply-saved-search", (event) => {
    applyFilterSnapshot(event.detail?.filters);
  });
  window.addEventListener("crewsouk:restore-market-scroll", (event) => {
    pendingScrollRestore = event.detail || null;
  });
  window.addEventListener("crewsouk:open-offer", (event) => {
    const offerId = Number(event.detail?.offerId);
    if (offerId) void openOfferDetail(offerId);
  });
}

let pendingScrollRestore = null;

function filtersPanel() {
  return document.getElementById("filtersPanel");
}

function setFiltersOpen(open, { animate = true } = {}) {
  const panel = filtersPanel();
  const body = document.getElementById("filtersBody");
  if (!panel) return;
  const isOpen = panel.classList.contains("is-open");
  if (open === isOpen && animate) return;
  panel.classList.toggle("is-open", open);
  document.getElementById("filtersToggle")?.setAttribute("aria-expanded", open ? "true" : "false");
  if (!body) return;
  if (filtersBodyTimer) {
    clearTimeout(filtersBodyTimer);
    filtersBodyTimer = null;
  }
  if (!animate) {
    body.style.height = open ? "auto" : "0px";
    return;
  }
  const inner = body.firstElementChild;
  const startHeight = body.getBoundingClientRect().height;
  body.style.height = `${startHeight}px`;
  void body.offsetHeight;
  if (open) {
    const target = inner ? inner.scrollHeight : body.scrollHeight;
    body.style.height = `${target}px`;
    filtersBodyTimer = setTimeout(() => {
      filtersBodyTimer = null;
      if (panel.classList.contains("is-open")) body.style.height = "auto";
    }, 680);
  } else {
    body.style.height = "0px";
  }
}

function initFilterPanel() {
  const panel = filtersPanel();
  const toggle = document.getElementById("filtersToggle");
  if (!panel || !toggle || filtersBound) return;
  filtersBound = true;
  setFiltersOpen(true, { animate: false });
  toggle.addEventListener("click", () => {
    setFiltersOpen(!panel.classList.contains("is-open"));
  });
}

function initWatchlistAccordion() {
  const panel = document.getElementById("watchlistPanel");
  const toggle = document.getElementById("watchlistToggle");
  const body = document.getElementById("watchlistBody");
  const inner = body?.firstElementChild;
  if (!panel || !toggle || !body || !inner || panel.dataset.accordionReady) return;
  panel.dataset.accordionReady = "1";
  setupAccordion({ root: panel, toggle, body, inner, open: false, animate: false });
}

async function loadWatchlist() {
  try {
    const data = await api.get("/api/watchlist");
    watches = data.watches || [];
  } catch {
    watches = [];
  }
  renderWatchlist();
}

function renderMarketSkeleton() {
  const list = document.getElementById("marketList");
  if (!list || list.children.length) return;
  for (let index = 0; index < 3; index += 1) {
    list.appendChild(
      el(
        "div",
        { class: "skeleton-card", attrs: { "aria-hidden": "true" } },
        el("span", { class: "skeleton-line skeleton-title" }),
        el("span", { class: "skeleton-line skeleton-short" }),
        el("span", { class: "skeleton-line" }),
        el("span", { class: "skeleton-line skeleton-medium" })
      )
    );
  }
  const summary = document.getElementById("marketSummary");
  if (summary && !summary.textContent) summary.textContent = "Loading open offers…";
}

export async function refreshMarket(showToast = false) {
  if (editingOfferId) return;
  const list = document.getElementById("marketList");
  try {
    const data = await api.get(`/api/market?live=${Date.now()}`);
    if (editingOfferId) return;
    setMarketBillingState(data);
    offers = data.offers || [];
    const nextOfferIds = new Set(offers.map((offer) => offer.offerId));
    const firstLoad = !marketLoadedOnce;
    const freshOffer = offers.some((offer) => !knownOfferIds.has(offer.offerId));
    const wasLocked = marketWasLocked;
    knownOfferIds = nextOfferIds;
    marketLoadedOnce = true;
    marketWasLocked = Boolean(data.locked);
    const marketView = document.getElementById("view-market");
    const marketVisible = marketView && !marketView.hidden && !document.hidden;
    if (!firstLoad && !wasLocked && freshOffer && marketVisible && !data.locked) {
      haptic("double");
    }
    renderFreezeCard(document.getElementById("freezeBanner"), data.freeze, {
      preview: false
    });
    render();
    if (showToast && !data.locked) {
      toast(`Market refreshed: ${offers.length} open offer${offers.length === 1 ? "" : "s"}.`);
    }
  } catch (error) {
    clearLockedMarket();
    clear(list);
    const summary = document.getElementById("marketSummary");
    if (summary) summary.textContent = "";
    list.appendChild(
      el(
        "div",
        { class: "empty-state" },
        el("strong", { text: "Market unavailable" }),
        el("p", { text: errorText(error) })
      )
    );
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
  document.getElementById("filterSafetyPilot").checked = false;
  document.getElementById("filterContinent").value = "";
  document.getElementById("filterTripType").value = "";
  document.getElementById("filterSort").value = "fresh";
  render();
}

function currentFilterControls() {
  return {
    dateFrom: document.getElementById("filterDateFrom")?.value || "",
    dateTo: document.getElementById("filterDateTo")?.value || "",
    destination: (document.getElementById("filterDestination")?.value || "").trim().toUpperCase(),
    status: document.getElementById("filterStatus")?.value || "active",
    match: document.getElementById("filterMatch")?.value || "",
    compensation: Boolean(document.getElementById("filterCompensation")?.checked),
    safetyPilot: Boolean(document.getElementById("filterSafetyPilot")?.checked),
    continent: document.getElementById("filterContinent")?.value || "",
    tripType: document.getElementById("filterTripType")?.value || "",
    sort: document.getElementById("filterSort")?.value || "fresh"
  };
}

function currentFilterSnapshot() {
  return { ...currentFilterControls() };
}

function firstActiveFilterId() {
  const criteria = currentFilterControls();
  if (criteria.dateFrom) return "filterDateFrom";
  if (criteria.dateTo) return "filterDateTo";
  if (criteria.destination) return "filterDestination";
  if (criteria.continent) return "filterContinent";
  if (criteria.match) return "filterMatch";
  if (criteria.compensation) return "filterCompensation";
  if (criteria.safetyPilot) return "filterSafetyPilot";
  if (criteria.status !== "active") return "filterStatus";
  return "filterDateFrom";
}

function rangeForCriteria(criteria) {
  const from = parseMarketDate(criteria.dateFrom || "");
  const to = parseMarketDate(criteria.dateTo || "");
  if (from.error || to.error) return { from: null, to: null, error: from.error || to.error };
  if (from.iso && to.iso && from.iso > to.iso) {
    return { from: null, to: null, error: "The start date is after the end date." };
  }
  return { from: from.iso, to: to.iso, error: "" };
}

function startsWithin72Hours(offer) {
  if (!offer.startDate) return false;
  const start = Date.parse(`${offer.startDate}T00:00:00+04:00`);
  if (!Number.isFinite(start)) return false;
  const diff = start - Date.now();
  return diff >= 0 && diff <= 72 * 60 * 60 * 1000;
}

function matchesCriteria(offer, criteria, range) {
  if (range.error) return false;
  if (range.from && range.to) {
    if (!offer.startDate || !offer.endDate) return false;
    if (offer.startDate < range.from || offer.endDate > range.to) return false;
  } else if (range.from) {
    if (offer.startDate !== range.from) return false;
  } else if (range.to) {
    if (offer.endDate !== range.to) return false;
  }
  const destination = criteria.destination;
  if (destination && !offer.routeCodes?.includes(destination) && !offer.route?.includes(destination)) {
    return false;
  }
  if (
    criteria.continent &&
    !(offer.continents || []).includes(criteria.continent) &&
    (offer.continent || "Unknown") !== criteria.continent
  ) {
    return false;
  }
  if (criteria.tripType === "freighter") {
    if (!offer.freighter) return false;
  } else if (criteria.tripType === "freighter") {
    if (!offer.freighter) return false;
  } else if (criteria.tripType && (offer.tripKind || "unknown") !== criteria.tripType) return false;
  if (criteria.status === "expiring" && !startsWithin72Hours(offer)) return false;
  if (criteria.match && offer.match?.verdict !== criteria.match) return false;
  if (criteria.compensation && !offer.compensation) return false;
  if (criteria.safetyPilot && !offer.safetyPilot) return false;
  return true;
}

function filtered(range = dateRangeValues()) {
  const criteria = currentFilterControls();
  return offers.filter((offer) => matchesCriteria(offer, criteria, range));
}

function hasActiveFilters(criteria = currentFilterControls()) {
  return Boolean(
    criteria.dateFrom ||
      criteria.dateTo ||
      criteria.destination ||
      criteria.continent ||
      criteria.tripType ||
      criteria.match ||
      criteria.compensation ||
      criteria.safetyPilot ||
      criteria.status !== "active"
  );
}

function activeFilterLabel(criteria = currentFilterSnapshot()) {
  const parts = [];
  if (criteria.destination) parts.push(criteria.destination.toUpperCase());
  const from = parseMarketDate(criteria.dateFrom || "").iso;
  const to = parseMarketDate(criteria.dateTo || "").iso;
  if (from && to) parts.push(formatDateRange(from, to));
  else if (from) parts.push(`from ${formatDateRange(from, from)}`);
  else if (to) parts.push(`until ${formatDateRange(to, to)}`);
  if (criteria.continent) parts.push(criteria.continent);
  if (criteria.tripType) {
    parts.push(
      criteria.tripType === "augmenting"
        ? "Augmenting"
        : criteria.tripType === "deadheading"
          ? "Deadheading"
          : criteria.tripType === "freighter"
            ? "Freighter (DWC)"
            : "Standard trip"
    );
  }
  if (criteria.match) {
    parts.push(
      criteria.match === "fit"
        ? "Fits"
        : criteria.match === "possible"
          ? "Possible"
          : "Conflict"
    );
  }
  if (criteria.compensation) parts.push("Compensation");
  if (criteria.safetyPilot) parts.push("Safety pilot");
  if (criteria.status === "expiring") parts.push("Expiring <72h");
  return parts.join(" · ");
}

function applyFilterSnapshot(snapshot) {
  if (!snapshot) return;
  const set = (id, value) => {
    const node = document.getElementById(id);
    if (!node) return;
    if (node.type === "checkbox") node.checked = Boolean(value);
    else node.value = value ?? "";
  };
  set("filterDateFrom", snapshot.dateFrom);
  set("filterDateTo", snapshot.dateTo);
  set("filterDestination", snapshot.destination);
  set("filterStatus", snapshot.status || "active");
  set("filterMatch", snapshot.match);
  set("filterCompensation", snapshot.compensation);
  set("filterSafetyPilot", snapshot.safetyPilot);
  set("filterContinent", snapshot.continent);
  set("filterTripType", snapshot.tripType);
  set("filterSort", snapshot.sort || "fresh");
  render();
}

function countNewForSaved(saved) {
  if (!saved?.filters || !saved?.lastCheckedAt) return 0;
  const since = new Date(saved.lastCheckedAt).getTime();
  if (!Number.isFinite(since)) return 0;
  const range = rangeForCriteria(saved.filters);
  if (range.error) return 0;
  return offers.filter(
    (offer) =>
      matchesCriteria(offer, saved.filters, range) &&
      new Date(offer.postedAt || 0).getTime() > since
  ).length;
}

function syncFilterBar(active, label, count) {
  const bar = document.getElementById("marketFilterBar");
  const activeNode = document.getElementById("marketFilterActive");
  const summary = document.getElementById("marketSummary");
  if (bar) bar.hidden = !active;
  if (activeNode) {
    activeNode.textContent = `${label ? `${label} · ` : ""}${count} offer${count === 1 ? "" : "s"}`;
  }
  if (summary) summary.hidden = Boolean(active);
}

function applyPendingScrollRestore() {
  const restore = pendingScrollRestore;
  if (!restore) return;
  const detail = document.getElementById("offerDetailModal");
  if (detail && !detail.hidden) return;
  pendingScrollRestore = null;
  requestAnimationFrame(() => {
    if (restore.offerId) {
      const card = document.querySelector(`.offer-card[data-offer-id="${restore.offerId}"]`);
      if (card) {
        card.scrollIntoView({ block: "center", behavior: "auto" });
        return;
      }
    }
    if (restore.y) window.scrollTo({ top: restore.y, behavior: "auto" });
  });
}

function updateSavedSearchChip() {
  const wrap = document.getElementById("savedSearch");
  if (!wrap) return;
  const saved = getSavedSearch();
  if (!saved) {
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  const label = document.getElementById("savedSearchLabel");
  if (label) label.textContent = `My ${saved.label || "saved"} search`;
  const badge = document.getElementById("savedSearchNew");
  if (badge) {
    const count = countNewForSaved(saved);
    badge.hidden = count <= 0;
    badge.textContent = count > 0 ? `${count} new since your last check` : "";
  }
}

function sortVisible(list) {
  const sort = document.getElementById("filterSort").value;
  const ordered = [...list];
  if (sort === "added") {
    ordered.sort(
      (a, b) =>
        String(b.freshness || "").localeCompare(String(a.freshness || "")) ||
        b.offerId - a.offerId
    );
  } else if (sort === "fresh") {
    ordered.sort(
      (a, b) =>
        String(b.postedAt || "").localeCompare(String(a.postedAt || "")) ||
        b.offerId - a.offerId
    );
  } else if (sort === "date-asc") {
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

function marketPageSize() {
  return window.matchMedia("(max-width: 640px)").matches ? 8 : 16;
}

function filterSignature() {
  const controls = [...document.querySelectorAll("#filtersPanel input, #filtersPanel select")];
  const state = controls
    .map((input) => `${input.id}:${input.type === "checkbox" ? (input.checked ? "1" : "0") : input.value}`)
    .join("|");
  const sort = document.getElementById("filterSort")?.value || "";
  return `${state}|sort:${sort}`;
}

function ensureMarketProgress() {
  if (marketProgress) return marketProgress;
  const list = document.getElementById("marketList");
  if (!list) return null;
  marketProgress = el(
    "div",
    {
      class: "market-progress",
      id: "marketProgress",
      attrs: { role: "status", "aria-live": "polite" }
    },
    el("span", { class: "market-progress-text", id: "marketProgressText" }),
    el("span", { class: "market-progress-loader", attrs: { "aria-hidden": "true" } })
  );
  list.after(marketProgress);
  if ("IntersectionObserver" in window) {
    marketObserver = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) appendMarketPage();
      },
      { rootMargin: "900px 0px 0px 0px", threshold: 0 }
    );
    marketObserver.observe(marketProgress);
  }
  return marketProgress;
}

function updateMarketProgress() {
  const progress = ensureMarketProgress();
  if (!progress) return;
  const total = orderedOffers.length;
  const text = progress.querySelector(".market-progress-text");
  const done = total === 0 || renderedCount >= total;
  progress.hidden = total === 0;
  progress.classList.toggle("is-done", done);
  if (!text) return;
  if (!total) text.textContent = "";
  else if (done) text.textContent = `All ${total} offer${total === 1 ? "" : "s"} shown`;
  else text.textContent = `Showing ${renderedCount} of ${total} · scroll for more`;
}

function appendMarketPage() {
  if (appendingPage) return;
  const list = document.getElementById("marketList");
  if (!list || renderedCount >= orderedOffers.length) return;
  appendingPage = true;
  const next = orderedOffers.slice(renderedCount, renderedCount + marketPageSize());
  const cards = next.map((offer) => offerCard(offer));
  const fragment = document.createDocumentFragment();
  for (const card of cards) fragment.appendChild(card);
  list.appendChild(fragment);
  renderedCount += cards.length;
  updateMarketProgress();
  updateExpiryIndicators();
  if (cards.length) animateCards(cards);
  appendingPage = false;
  if (renderedCount < orderedOffers.length && marketProgress) {
    const rect = marketProgress.getBoundingClientRect();
    if (rect.top < window.innerHeight + 900) {
      requestAnimationFrame(appendMarketPage);
    }
  }
}

function render() {
  const list = document.getElementById("marketList");
  const summary = document.getElementById("marketSummary");
  const dateError = document.getElementById("marketDateError");
  const marketVisible = !document.getElementById("view-market")?.hidden;
  const oldRects = new Map();
  if (marketVisible) {
    for (const card of list.querySelectorAll(".offer-card")) {
      oldRects.set(card.dataset.offerId, card.getBoundingClientRect());
    }
  }
  renderWatchlist();
  if (isMarketLocked()) {
    renderLockedMarket();
    return;
  }
  clearLockedMarket();
  const range = dateRangeValues();
  dateError.textContent = range.error || "";
  const visible = filtered(range);
  const criteria = currentFilterControls();
  const filterActive = hasActiveFilters(criteria) && !range.error;
  const filterLabel = filterActive ? activeFilterLabel(criteria) : "";
  const signature = filterSignature();
  const previousSignature = lastFilterSignature;
  const filterChanged = signature !== previousSignature;
  if (
    marketVisible &&
    filterChanged &&
    previousSignature &&
    list.children.length &&
    !prefersReducedMotion()
  ) {
    const ghost = list.cloneNode(true);
    ghost.classList.add("market-list-ghost");
    ghost.setAttribute("aria-hidden", "true");
    const wrapper = document.getElementById("marketResults");
    if (wrapper) wrapper.appendChild(ghost);
    const fade = ghost.animate(
      [
        { opacity: 1 },
        { opacity: 0 }
      ],
      { duration: 220, easing: "ease-out", fill: "forwards" }
    );
    fade.onfinish = () => ghost.remove();
    window.setTimeout(() => ghost.remove(), 400);
  }
  clear(list);
  syncCompactFilters();
  if (filterChanged) {
    lastFilterSignature = signature;
    renderedCount = 0;
  }
  orderedOffers = range.error ? [] : sortVisible(visible);
  renderedCount = Math.min(
    orderedOffers.length,
    Math.max(renderedCount, marketPageSize())
  );
  if (range.error) {
    summary.textContent = "Check the date range.";
  } else if (!offers.length) {
    summary.textContent = "";
  } else if (visible.length === offers.length) {
    summary.textContent = `${offers.length} open offer${offers.length === 1 ? "" : "s"}.`;
  } else {
    summary.textContent = `${visible.length} of ${offers.length} open offer${
      offers.length === 1 ? "" : "s"
    } match.`;
  }
  syncFilterBar(filterActive, filterLabel, visible.length);
  marketStateChanged({
    hasFilters: filterActive,
    label: filterLabel,
    visible: visible.length,
    total: offers.length,
    snapshot: criteria
  });
  updateSavedSearchChip();
  if (!visible.length) {
    ensureMarketProgress();
    updateMarketProgress();
    applyPendingScrollRestore();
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
    }
    list.appendChild(empty);
    return;
  }
  const renderedCards = [];
  for (const offer of orderedOffers.slice(0, renderedCount)) {
    const card = offerCard(offer);
    renderedCards.push(card);
    list.appendChild(card);
  }
  updateExpiryIndicators();
  ensureMarketProgress();
  updateMarketProgress();
  applyPendingScrollRestore();
  if (marketVisible && renderedCount < orderedOffers.length && marketProgress) {
    requestAnimationFrame(() => {
      if (renderedCount >= orderedOffers.length || !marketProgress) return;
      if (marketProgress.getBoundingClientRect().top < window.innerHeight + 900) {
        appendMarketPage();
      }
    });
  }
  if (!marketVisible) return;
  if (!oldRects.size) {
    animateCards(renderedCards);
    return;
  }
  const g = window.gsap;
  if (!g || prefersReducedMotion()) return;
  const freshCards = [];
  for (const card of renderedCards) {
    const old = oldRects.get(card.dataset.offerId);
    if (!old) {
      freshCards.push(card);
      continue;
    }
    const delta = old.top - card.getBoundingClientRect().top;
    if (Math.abs(delta) > 1) {
      g.fromTo(
        card,
        { y: delta },
        { y: 0, duration: 0.5, ease: "power3.out", clearProps: "transform" }
      );
    }
  }
  if (freshCards.length) {
    g.fromTo(
      freshCards,
      {
        y: 10,
        opacity: 0,
        scale: 0.992
      },
      {
        y: 0,
        opacity: 1,
        scale: 1,
        duration: 0.36,
        stagger: 0.045,
        ease: "power2.out",
        clearProps: "transform,opacity"
      }
    );
  }
}

function expiryCountdown(expiresAt) {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(ms)) return null;
  if (ms <= 0) return "Expires now";
  const hours = Math.ceil(ms / 3_600_000);
  if (hours < 1) return "Expires in <1h";
  if (hours < 72) return `Expires in ${hours}h`;
  const days = Math.ceil(hours / 24);
  return `Expires in ${days}d`;
}

const EXPIRY_WINDOW_MS = 72 * 3_600_000;
const EXPIRY_RING_CIRC = 2 * Math.PI * 8;

function setExpiryRing(ring, fraction) {
  if (!ring) return;
  const value = Math.max(0, Math.min(1, Number(fraction) || 0));
  ring.style.setProperty("--expiry-progress", String(value));
}

function expiryRing(fraction) {
  const ring = el("span", { class: "expiry-ring", attrs: { "aria-hidden": "true" } });
  ring.innerHTML =
    '<svg viewBox="0 0 20 20"><circle class="expiry-ring-track" cx="10" cy="10" r="8"/><circle class="expiry-ring-value" cx="10" cy="10" r="8" stroke-dasharray="50.265"/></svg>';
  setExpiryRing(ring, fraction);
  return ring;
}

function expiryPill(offer) {
  const text = expiryCountdown(offer.expiresAt);
  if (!text) return null;
  const ms = new Date(offer.expiresAt).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms > EXPIRY_WINDOW_MS) return null;
  const pill = el("span", {
    class: "badge expiring expiry-pill",
    dataset: { expiresAt: offer.expiresAt },
    attrs: { "aria-label": `${text} — offer expires soon` }
  });
  pill.appendChild(expiryRing(ms / EXPIRY_WINDOW_MS));
  pill.appendChild(el("span", { class: "expiry-label", text }));
  pill.title = `This offer leaves the Market at ${formatDateTime(offer.expiresAt)} (24 hours before the duty, Dubai time).`;
  return pill;
}

function updateExpiryIndicators() {
  const now = Date.now();
  for (const pill of document.querySelectorAll(".expiry-pill")) {
    const expiresAt = pill.dataset.expiresAt;
    const ms = new Date(expiresAt).getTime() - now;
    const text = expiryCountdown(expiresAt);
    if (!text || !Number.isFinite(ms) || ms <= 0 || ms > EXPIRY_WINDOW_MS) {
      pill.hidden = true;
      continue;
    }
    pill.hidden = false;
    const label = pill.querySelector(".expiry-label");
    if (label) label.textContent = text;
    pill.setAttribute("aria-label", `${text} — offer expires soon`);
    setExpiryRing(pill.querySelector(".expiry-ring"), ms / EXPIRY_WINDOW_MS);
  }
}


function openLayoverCity(city, downloadUrl) {
  const universal = city.url;
  const isAndroid = /Android/i.test(navigator.userAgent || "");
  if (!isAndroid) {
    window.location.href = universal;
    return;
  }
  const custom = `layoverloop://layoverloop.app/destination.html?city=${encodeURIComponent(
    city.slug
  )}`;
  let opened = false;
  let timer = null;
  const cleanup = () => {
    if (timer) window.clearTimeout(timer);
    timer = null;
    document.removeEventListener("visibilitychange", onVisibility);
  };
  const onVisibility = () => {
    if (document.hidden) {
      opened = true;
      cleanup();
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  timer = window.setTimeout(() => {
    cleanup();
    if (!opened && !document.hidden) {
      window.location.href = downloadUrl || universal;
    }
  }, 1500);
  window.location.href = custom;
}

function layoverCityLink(city, downloadUrl) {
  const link = el("a", {
    class: "layover-city-link",
    href: city.url,
    target: "_blank",
    rel: "noopener noreferrer",
    title: `Open the ${city.name} guide in LayoverLoop`,
    text: city.name
  });
  link.addEventListener("click", (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    openLayoverCity(city, downloadUrl);
  });
  return link;
}

function layoverLinks(offer, { compact = false } = {}) {
  const cities = Array.isArray(offer.layoverCities) ? offer.layoverCities : [];
  if (!cities.length) return null;
  const parts = [];
  cities.forEach((city, index) => {
    if (index > 0) {
      parts.push(index === cities.length - 1 ? " or " : ", ");
    }
    parts.push(layoverCityLink(city, offer.layoverDownloadUrl));
  });
  return el(
    compact ? "p" : "div",
    { class: compact ? "layover-line is-compact" : "layover-line" },
    "Check out colleagues’ tips for ",
    ...parts,
    " on LayoverLoop",
    !compact && offer.layoverDownloadUrl
      ? el("a", {
          class: "layover-get-app",
          href: offer.layoverDownloadUrl,
          target: "_blank",
          rel: "noopener noreferrer",
          text: "Get the app"
        })
      : null
  );
}

function wantedDisplayText(offer) {
  const routes = Array.isArray(offer.wantedRoutes)
    ? offer.wantedRoutes.map((route) => String(route || "").trim()).filter(Boolean)
    : [];
  const types = Array.isArray(offer.wantedTypes)
    ? [
        ...new Set(
          offer.wantedTypes
            .map((type) => String(type || "").toUpperCase())
            .filter(Boolean)
        )
      ]
    : [];
  const text = String(offer.wantedText || "")
    .replace(/\b\d{6}\b/g, " ")
    .replace(/[•*]{6}/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
  const routeLabel = routes.join(" or ");
  const typeLabel = types.join("/");
  const codes = new Set();
  for (const route of routes) {
    for (const code of route.toUpperCase().split(/[^A-Z]+/)) {
      if (code.length === 3) codes.add(code);
    }
  }
  let leftover = text
    .replace(
      /\b(?:looking|for|want|wanted|need|needed|prefer|iso|in|search|of|seeking|any|anyone|anybody|have|has|got|anything|to|get|or|and)\b/gi,
      " "
    )
    .replace(/\b\d{6}\b/g, " ")
    .replace(/\b[A-Z]{3}\b/gi, (code) => (codes.has(code.toUpperCase()) ? " " : code));
  for (const type of types) {
    leftover = leftover.replace(new RegExp(`\\b${type}\\b`, "gi"), " ");
  }
  leftover = leftover.replace(/[^A-Za-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const structured = [routeLabel, typeLabel].filter(Boolean);
  const onlyStructured = structured.length > 0 && !leftover;
  const bits = [];
  if (onlyStructured) bits.push(structured.join(" · "));
  else if (text) bits.push(text);
  const wantedDates = formatWantedDates(offer.wantedDates);
  if (wantedDates) bits.push(wantedDates);
  if (!onlyStructured && text) {
    const upper = text.toUpperCase();
    if (routeLabel && !upper.includes(routeLabel.toUpperCase())) bits.push(routeLabel);
    if (typeLabel && !upper.includes(typeLabel.toUpperCase())) bits.push(typeLabel);
  }
  return bits.filter(Boolean).join(" · ");
}

function inferredFlightNumbers(offer) {
  return (offer.flightCandidates || [])
    .map((candidate) => candidate.flightNumber)
    .filter(Boolean);
}

function inferredFlightLabel(numbers, { id = null } = {}) {
  const label = el("span", { class: "duty-code inferred-flight" });
  if (id) label.id = id;
  numbers.forEach((number, index) => {
    if (index > 0) label.appendChild(el("span", { class: "inferred-flight-or", text: "or" }));
    label.appendChild(el("span", { class: "inferred-flight-number", text: String(number) }));
  });
  return label;
}

function inferredFlightPill(offer) {
  if (!offer.flightInferred) return null;
  if (inferredFlightNumbers(offer).length < 2) return null;
  return el("span", { class: "badge inferred-pill", text: "Flight not specified" });
}

function offerCard(offer) {
  const card = el("article", {
    class: "offer-card",
    dataset: { offerId: String(offer.offerId) },
    attrs: { "aria-labelledby": `offer-${offer.offerId}-title` }
  });
  const titleId = `offer-${offer.offerId}-title`;
  const inferredNumbers = offer.dutyCode ? [] : inferredFlightNumbers(offer);
  const hasInferred = inferredNumbers.length > 0;
  const titleNode = offer.dutyCode
    ? el("span", { id: titleId, class: "duty-code", text: offer.dutyCode })
    : hasInferred
      ? inferredFlightLabel(inferredNumbers, { id: titleId })
      : el("span", {
          id: titleId,
          class: "route",
          text:
            offer.category === "off"
              ? "OFF"
              : offer.category === "training"
                ? "TRAINING"
                : offer.route || "Duty needs review"
        });
  const top = el(
    "div",
    { class: "offer-topline" },
    el(
      "div",
      { class: "offer-duty" },
      titleNode,
      offer.route && (offer.dutyCode || hasInferred)
        ? el("span", { class: "route", text: offer.route })
        : null
    ),
    offer.continent ? el("span", { class: "continent-chip", text: offer.continent }) : null
  );
  card.appendChild(top);
  const departure = offer.departure;
  const departureNode =
    departure?.time && departure.confidence === "exact"
      ? el("span", {
          class: "offer-departure",
          attrs: { title: "Local departure time" },
          text: `STD: ${departure.time} L`
        })
      : null;
  const flightPill = inferredFlightPill(offer);
  if (flightPill) {
    card.appendChild(el("div", { class: "inferred-pill-row" }, flightPill));
  }
  card.appendChild(
    el(
      "div",
      { class: "offer-status-row" },
      el(
        "div",
        { class: "offer-date" },
        el("span", { text: formatDateRange(offer.startDate, offer.endDate) }),
        departureNode
      ),
      el(
        "div",
        { class: "action-row" },
        expiryPill(offer),
        matchBadge(offer.match)
      )
    )
  );
  const meta = el("div", { class: "offer-meta" });
  if (offer.compensation) {
    meta.appendChild(el("div", { class: "action-row" }, badge("💰 Compensation offered", "compensation")));
  }
  if (offer.safetyPilot) {
    meta.appendChild(el("div", { class: "action-row" }, badge("Safety pilot", "possible")));
  }
  if (offer.freighter) {
    meta.appendChild(el("div", { class: "action-row" }, badge("Freighter (DWC)", "possible")));
  }
  if (offer.posterNote) {
    meta.appendChild(el("div", {}, el("strong", { text: "Poster note: " }), el("span", { text: offer.posterNote })));
  }
  const wantedText = wantedDisplayText(offer);
  if (wantedText) {
    meta.appendChild(
      el("div", {}, el("strong", { text: "Wanted: " }), el("span", { text: wantedText }))
    );
  }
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
        : offer.staffIdKnown
          ? el("span", {
              class: "fine-print",
              text: " · Masked. Referral verification required."
            })
          : el("span", {
              class: "fine-print",
              text: " · Not included in this post."
            })
    )
  );
  card.appendChild(meta);
  const layover = layoverLinks(offer, { compact: true });
  if (layover) card.appendChild(layover);

  const match = offer.match || {};
  // Compare card: show when the dates and/or requested duty actually fit
  // (green), or when both are merely possible (yellow). Any red side hides it.
  const dateColor = fitColor(match.dateFit, match.dateFitStatus);
  const wantReciprocal = hasWanted(offer);
  const reciprocalColor = wantReciprocal
    ? fitColor(match.reciprocalFit, match.reciprocalFitStatus)
    : null;
  const anyRed = dateColor === "red" || reciprocalColor === "red";
  const anyGreen = dateColor === "green" || reciprocalColor === "green";
  const bothYellow =
    dateColor === "yellow" && (reciprocalColor === null || reciprocalColor === "yellow");
  const showCompare =
    Boolean(match.calendarPreview?.days?.length) && !anyRed && (anyGreen || bothYellow);
  const matchBox = el("div", { class: "match-box" });
  matchBox.appendChild(
    el(
      "div",
      { class: "action-row" },
      fitChip("Date fit", match.dateFit, match.dateFitStatus),
      hasWanted(offer)
        ? fitChip("Requested duty", match.reciprocalFit, match.reciprocalFitStatus)
        : null
    )
  );
  if (Array.isArray(match.factors) && match.factors.length) {
    matchBox.appendChild(renderMatchFactors(match.factors));
  }
  if (showCompare) {
    matchBox.appendChild(renderDateFitPreview(match.calendarPreview, { compact: true }));
  }
  if (match.reason && !(Array.isArray(match.factors) && match.factors.length)) {
    matchBox.appendChild(el("div", { class: "reason", text: match.reason }));
  }
  card.appendChild(matchBox);
  const mutual = renderMutualMatches(offer);
  if (mutual) card.appendChild(mutual);
  const footer = el(
    "div",
    { class: "offer-footer" },
    el("span", { text: `Updated ${relativeTime(offer.freshness)}` }),
    el("span", { text: `Offer #${offer.offerId}` }),
    offer.attributionStatus === "provisional"
      ? el("span", { class: "warning-line", text: "Poster's staff ID not yet confirmed" })
      : null
  );
  const footerActions = el("div", { class: "action-row" });
  footerActions.appendChild(
    el(
      "button",
      {
        class: "button ghost small",
        type: "button",
        onclick: () => openOfferDetail(offer.offerId)
      },
      "Details"
    )
  );
  if (window.__swapUser?.role === "admin") {
    footerActions.appendChild(
      el(
        "button",
        {
          class: "button ghost small",
          type: "button",
          onclick: () => openSourceInspector(offer.offerId)
        },
        "Review image"
      )
    );
  }
  if (offer.canEdit) {
    footerActions.appendChild(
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
  footer.appendChild(footerActions);
  card.appendChild(footer);
  return card;
}

function hasWanted(offer) {
  return Boolean(
    offer?.wantedText ||
      (Array.isArray(offer?.wantedDates) && offer.wantedDates.length) ||
      (Array.isArray(offer?.wantedRoutes) && offer.wantedRoutes.length)
  );
}

function renderMatchFactors(factors) {
  const list = el("ul", { class: "match-factors" });
  for (const factor of factors) {
    list.appendChild(
      el(
        "li",
        { class: `match-factor is-${factor.status || "possible"}` },
        el("span", { class: "match-factor-dot", attrs: { "aria-hidden": "true" } }),
        el(
          "span",
          { class: "match-factor-copy" },
          el("span", { class: "match-factor-label", text: `${factor.label}: ` }),
          el("span", { text: factor.detail || "" })
        )
      )
    );
  }
  return list;
}

function renderMutualMatches(offer) {
  const matches = Array.isArray(offer.mutualMatches) ? offer.mutualMatches : [];
  if (!matches.length) return null;
  const box = el(
    "div",
    { class: "mutual-match" },
    el("strong", { text: "Possible mutual swap" }),
    el("span", {
      class: "fine-print",
      text: "Both offers match what the other is asking for. Open the other offer to compare."
    })
  );
  const list = el("div", { class: "mutual-match-list" });
  for (const match of matches) {
    list.appendChild(
      el(
        "button",
        {
          class: "mutual-match-link",
          type: "button",
          onclick: () => openOfferDetail(match.offerId)
        },
        `Offer #${match.offerId} · ${match.label || match.route || match.dutyCode || "duty"}`
      )
    );
  }
  box.appendChild(list);
  return box;
}

function fitChip(label, fit, status) {
  if (fit) return badge(`${label}: fit`, "fit");
  if (status === "conflict") return badge(`${label}: conflict`, "conflict");
  if (label === "Date fit") {
    return status === "possible"
      ? badge("Date fit: possible", "possible")
      : badge("Date fit: check roster", "possible");
  }
  return badge("Requested duty: check details", "possible");
}

// green = fit, yellow = possible/unknown, red = conflict.
function fitColor(fit, status) {
  if (fit || status === "fit") return "green";
  if (status === "conflict") return "red";
  return "yellow";
}

function watchDateText(watch) {
  if (watch.startDate && watch.endDate) return formatDateRange(watch.startDate, watch.endDate);
  if (watch.startDate) return `from ${formatDateRange(watch.startDate, watch.startDate)}`;
  if (watch.endDate) return `until ${formatDateRange(watch.endDate, watch.endDate)}`;
  return "";
}

function watchLabel(watch) {
  const bits = [];
  if (watch.route) bits.push(String(watch.route).toUpperCase());
  const dates = watchDateText(watch);
  if (dates) bits.push(dates);
  if (watch.safetyPilot) bits.push("Safety pilot");
  if (watch.compensation) bits.push("Compensation");
  if (watch.freighter) bits.push("Freighter (DWC)");
  if (watch.augmenting && watch.deadheading) bits.push("Augmenting or deadheading");
  else if (watch.augmenting) bits.push("Augmenting");
  else if (watch.deadheading) bits.push("Deadheading");
  return bits.join(" · ") || "Watch";
}

function watchMatchesOffer(offer, watch) {
  if (watch.route) {
    const route = String(watch.route).toUpperCase();
    const inCodes = (offer.routeCodes || []).some((code) => String(code).toUpperCase() === route);
    const inRoute = String(offer.route || "").toUpperCase().includes(route);
    if (!inCodes && !inRoute) return false;
  }
  const start = watch.startDate || watch.endDate;
  const end = watch.endDate || watch.startDate;
  if (start || end) {
    if (!offer.startDate || !offer.endDate) return false;
    if (offer.startDate > end || offer.endDate < start) return false;
  }
  if (watch.safetyPilot && !offer.safetyPilot) return false;
  if (watch.compensation && !offer.compensation) return false;
  if (watch.freighter && !offer.freighter) return false;
  const wantAugmenting = Boolean(watch.augmenting);
  const wantDeadheading = Boolean(watch.deadheading);
  if (wantAugmenting || wantDeadheading) {
    const kind = offer.tripKind;
    const ok =
      (wantAugmenting && kind === "augmenting") || (wantDeadheading && kind === "deadheading");
    if (!ok) return false;
  }
  return Boolean(
    watch.route ||
      watch.startDate ||
      watch.endDate ||
      watch.safetyPilot ||
      watch.compensation ||
      watch.freighter ||
      wantAugmenting ||
      wantDeadheading
  );
}

function renderWatchlist() {
  const countNode = document.getElementById("watchCount");
  if (countNode) countNode.textContent = String(watches.length);
  const container = document.getElementById("watchlistItems");
  if (!container) return;
  clear(container);
  if (!watches.length) {
    container.appendChild(
      el("p", {
        class: "fine-print",
        text: "No alerts yet. Add a route, dates, or trip type to get notified when a match appears."
      })
    );
    return;
  }
  for (const watch of watches) {
    const matches = offers.filter((offer) => watchMatchesOffer(offer, watch)).length;
    container.appendChild(
      el(
        "div",
        { class: "watch-item" },
        el(
          "div",
          { class: "watch-copy" },
          el("strong", { text: watchLabel(watch) }),
          el("span", {
            class: "fine-print",
            text: matches
              ? `${matches} open offer${matches === 1 ? "" : "s"} match now`
              : "No open matches right now"
          })
        ),
        el(
          "button",
          {
            class: "button ghost small",
            type: "button",
            onclick: () => removeWatch(watch.id)
          },
          "Remove"
        )
      )
    );
  }
}

async function addWatchFromForm(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const errorNode = document.getElementById("watchError");
  const route = document.getElementById("watchRoute").value.trim();
  const from = parseMarketDate(document.getElementById("watchFrom").value);
  const to = parseMarketDate(document.getElementById("watchTo").value);
  if (from.error || to.error) {
    errorNode.textContent = from.error || to.error;
    return;
  }
  const safetyPilot = document.getElementById("watchSafetyPilot").checked;
  const compensation = document.getElementById("watchCompensation").checked;
  const augmenting = document.getElementById("watchAugmenting").checked;
  const deadheading = document.getElementById("watchDeadheading").checked;
  const freighter = document.getElementById("watchFreighter").checked;
  if (
    !route &&
    !from.iso &&
    !to.iso &&
    !safetyPilot &&
    !compensation &&
    !augmenting &&
    !deadheading &&
    !freighter
  ) {
    errorNode.textContent =
      "Add a route, a date, safety pilot, compensation, augmenting, deadheading, or freighter.";
    return;
  }
  errorNode.textContent = "";
  const button = form.querySelector("button[type='submit']");
  button.disabled = true;
  try {
    const telegram = await api.get("/api/auth/telegram/status").catch(() => null);
    const data = await api.post("/api/watchlist", {
      route: route || null,
      startDate: from.iso,
      endDate: to.iso,
      safetyPilot,
      compensation,
      augmenting,
      deadheading,
      freighter
    });
    watches = [data.watch, ...watches.filter((watch) => watch.id !== data.watch.id)];
    document.getElementById("watchRoute").value = "";
    document.getElementById("watchFrom").value = "";
    document.getElementById("watchTo").value = "";
    document.getElementById("watchSafetyPilot").checked = false;
    document.getElementById("watchCompensation").checked = false;
    document.getElementById("watchAugmenting").checked = false;
    document.getElementById("watchDeadheading").checked = false;
    document.getElementById("watchFreighter").checked = false;
    renderWatchlist();
    void autoEnableNotifications();
    if (telegram?.configured && !telegram.linked) {
      toast("Watch saved. Connect Telegram to get alerts.");
      window.dispatchEvent(new CustomEvent("open-telegram-settings"));
    } else if (telegram && !telegram.configured) {
      toast("Watch saved. Telegram alerts are not configured on this deployment.");
    } else {
      toast("Watch added. Alerts follow your Telegram settings.");
    }
  } catch (error) {
    errorNode.textContent = errorText(error);
  } finally {
    button.disabled = false;
  }
}

async function removeWatch(id) {
  try {
    await api.del(`/api/watchlist/${id}`);
    watches = watches.filter((watch) => watch.id !== id);
    renderWatchlist();
    toast("Watch removed.");
  } catch (error) {
    toast(errorText(error), "error");
  }
}

let offerScrollY = null;
function lockOfferScroll() {
  if (offerScrollY !== null) return;
  offerScrollY = window.scrollY || window.pageYOffset || 0;
  document.documentElement.style.overflow = "hidden";
  document.body.style.position = "fixed";
  document.body.style.top = `-${offerScrollY}px`;
  document.body.style.left = "0";
  document.body.style.right = "0";
  document.body.style.width = "100%";
  document.body.style.overflow = "hidden";
}

function unlockOfferScroll() {
  if (offerScrollY === null) return;
  const scrollY = offerScrollY;
  offerScrollY = null;
  document.documentElement.style.overflow = "";
  document.body.style.position = "";
  document.body.style.top = "";
  document.body.style.left = "";
  document.body.style.right = "";
  document.body.style.width = "";
  document.body.style.overflow = "";
  window.scrollTo(0, scrollY);
}

async function openOfferDetail(offerId) {
  markOfferOpened(offerId);
  const modal = document.getElementById("offerDetailModal");
  const body = document.getElementById("offerDetailBody");
  const title = document.getElementById("offerDetailTitle");
  if (title) title.textContent = "Offer details";
  clear(body);
  body.appendChild(el("p", { class: "fine-print", text: "Loading offer…" }));
  modal.hidden = false;
  document.documentElement.classList.add("modal-open");
  document.body.classList.add("modal-open");
  lockOfferScroll();
  try {
    const data = await api.get(`/api/offers/${offerId}`);
    renderOfferDetail(data.offer);
  } catch (error) {
    clear(body);
    body.appendChild(el("div", { class: "empty-state", text: errorText(error) }));
  }
}

function closeOfferDetail() {
  document.getElementById("offerDetailModal").hidden = true;
  document.documentElement.classList.remove("modal-open");
  document.body.classList.remove("modal-open");
  unlockOfferScroll();
}

async function openSourceInspector(offerId) {
  const modal = document.getElementById("offerDetailModal");
  const body = document.getElementById("offerDetailBody");
  const title = document.getElementById("offerDetailTitle");
  if (title) title.textContent = "Source review";
  clear(body);
  body.appendChild(el("p", { class: "fine-print", text: "Loading source image…" }));
  modal.hidden = false;
  document.documentElement.classList.add("modal-open");
  document.body.classList.add("modal-open");
  lockOfferScroll();
  try {
    const data = await api.get(`/api/admin/offers/${offerId}/source`);
    renderSourceInspector(data);
  } catch (error) {
    clear(body);
    body.appendChild(el("div", { class: "empty-state", text: errorText(error) }));
  }
}

function renderSourceInspector(data) {
  const body = document.getElementById("offerDetailBody");
  clear(body);
  const duty = data.duty || {};
  body.appendChild(
    el(
      "div",
      { class: "action-row" },
      el("span", { class: "badge neutral", text: `Offer #${data.offerId}` }),
      el("span", { class: "badge neutral", text: `Source #${data.sourceId}` }),
      el("span", { class: "badge neutral", text: data.status }),
      data.blockedReason
        ? el("span", { class: "badge possible", text: data.blockedReason })
        : null
    )
  );
  if (data.imageUrl) {
    const frame = el("div", { class: "source-inspector-frame" });
    const image = el("img", {
      src: data.imageUrl,
      alt: `Original source screenshot for offer ${data.offerId}`,
      class: "source-inspector-image"
    });
    frame.appendChild(image);
    const bbox = duty.bbox;
    if (bbox && bbox.width && bbox.height) {
      const box = el("div", { class: "source-inspector-box" });
      image.addEventListener("load", () => {
        const width = image.naturalWidth || data.mediaWidth || 1;
        const height = image.naturalHeight || data.mediaHeight || 1;
        box.style.left = `${(bbox.x / width) * 100}%`;
        box.style.top = `${(bbox.y / height) * 100}%`;
        box.style.width = `${(bbox.width / width) * 100}%`;
        box.style.height = `${(bbox.height / height) * 100}%`;
      });
      frame.appendChild(box);
    }
    body.appendChild(frame);
    body.appendChild(
      el("p", {
        class: "fine-print",
        text: "The highlighted box is the part we read. Compare it with the fields below."
      })
    );
  } else {
    body.appendChild(
      el("p", {
        class: "empty-state",
        text: "Source image unavailable (removed by retention or never downloaded)."
      })
    );
  }
  const grid = el("div", { class: "source-inspector-grid" });
  const field = (label, value) =>
    el("div", {}, el("strong", { text: `${label}: ` }), el("span", { text: value || "—" }));
  grid.appendChild(field("Category", duty.category));
  grid.appendChild(field("Duty code", duty.dutyCode));
  grid.appendChild(field("Route", duty.route));
  grid.appendChild(field("Dates", formatDateRange(duty.startDate, duty.endDate)));
  grid.appendChild(field("Staff ID", data.staff));
  grid.appendChild(field("Intent", data.intent));
  grid.appendChild(field("Attribution", data.attributionStatus));
  grid.appendChild(
    field("Confidence", duty.confidence != null ? String(duty.confidence) : null)
  );
  if (duty.uncertain) {
    grid.appendChild(el("p", { class: "warning-line", text: "This duty looks unsure. Check it." }));
  }
  body.appendChild(grid);
  if (data.caption) {
    body.appendChild(el("div", { class: "caption-box", text: data.caption }));
  }
  const rawText = duty.evidence?.rawText || duty.evidence?.evidence?.rawText;
  if (rawText) {
    body.appendChild(el("p", { class: "fine-print", text: `Screenshot text: ${rawText}` }));
  }
  if (data.occurredAt) {
    body.appendChild(el("p", { class: "fine-print", text: `Posted ${formatDateTime(data.occurredAt)}` }));
  }
}

function renderDateFitPreview(preview, { compact = false } = {}) {
  if (!preview?.days?.length) return null;
  const wrapper = el("div", { class: compact ? "swap-preview is-compact" : "swap-preview" });
  wrapper.appendChild(
    el(
      "div",
      { class: "swap-preview-title" },
      el("strong", { text: "Compare" }),
      el("span", { text: "One day either side" })
    )
  );
  const grid = el("div", { class: "swap-preview-grid" });
  grid.style.setProperty("--days", String(preview.days.length));
  grid.style.gridTemplateColumns = `${compact ? "3.9rem" : "5.4rem"} repeat(${preview.days.length}, minmax(0, 1fr))`;
  grid.appendChild(el("div", { class: "swap-preview-corner", attrs: { "aria-hidden": "true" } }));
  for (const day of preview.days) {
    const date = new Date(`${day.date}T12:00:00Z`);
    const weekday = new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC",
      weekday: "short"
    }).format(date);
    const dayNumber = String(date.getUTCDate()).padStart(2, "0");
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    grid.appendChild(
      el(
        "div",
        { class: day.incoming ? "swap-day-head is-on" : "swap-day-head" },
        el("span", { text: weekday }),
        el("strong", { text: dayNumber }),
        el("span", { text: month })
      )
    );
  }
  grid.appendChild(el("div", { class: "swap-preview-label", text: "Duty to swap" }));
  for (const day of preview.days) {
    grid.appendChild(
      el(
        "div",
        {
          class: day.incoming ? "swap-cell swap-offer is-on" : "swap-cell swap-offer",
          attrs: { "aria-label": `${day.date} ${day.incoming ? "duty to swap" : "outside the swap"}` }
        },
        day.incoming
          ? el("span", { text: day.incomingCodes?.length ? day.incomingCodes.join(" ") : "Duty" })
          : null
      )
    );
  }
  grid.appendChild(el("div", { class: "swap-preview-label", text: "Your roster" }));
  for (const day of preview.days) {
    const category = day.roster?.category || "free";
    grid.appendChild(
      el(
        "div",
        {
          class: `swap-cell roster-${category}`,
          attrs: { "aria-label": `${day.date} roster: ${day.roster?.label || "Free"}` }
        },
        el("span", {
          text: day.roster?.codes?.length
            ? day.roster.codes.join(" ")
            : day.roster?.label || "Free"
        })
      )
    );
  }
  wrapper.appendChild(grid);
  if (!compact) {
    wrapper.appendChild(
      el("p", {
        class: "fine-print",
        text: "This is how we read your roster. Days we can't read are never treated as free."
      })
    );
  }
  return wrapper;
}

function detailMatchBox(offer) {
  const match = offer.match || {};
  return el(
    "div",
    { class: "match-box" },
    el(
      "div",
      { class: "action-row" },
      fitChip("Date fit", match.dateFit, match.dateFitStatus),
      hasWanted(offer)
        ? fitChip("Requested duty", match.reciprocalFit, match.reciprocalFitStatus)
        : null
    ),
    Array.isArray(match.factors) && match.factors.length ? renderMatchFactors(match.factors) : null,
    match.calendarPreview ? renderDateFitPreview(match.calendarPreview) : null,
    match.reason && !(Array.isArray(match.factors) && match.factors.length)
      ? el("div", { class: "reason", text: match.reason })
      : null
  );
}

function formatPostedAt(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Not recorded";
  const weekday = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dubai",
    weekday: "long"
  }).format(date);
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dubai",
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  }).format(date);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dubai",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(date);
  return `${weekday}, ${day} at ${time} Dubai`;
}

function renderOfferDetail(offer) {
  const body = document.getElementById("offerDetailBody");
  clear(body);
  const wantedText = wantedDisplayText(offer) || "Not stated";
  const sourceTimes = Array.isArray(offer.times) ? offer.times.filter(Boolean).join(", ") : "";
  const inferredDetailNumbers = offer.dutyCode ? [] : inferredFlightNumbers(offer);
  const hasInferredDetail = inferredDetailNumbers.length > 0;
  const detailPill = inferredFlightPill(offer);
  const expiryText = `${expiryCountdown(offer.expiresAt) || "—"} · ${formatDateTime(offer.expiresAt)}`;

  const head = el(
    "div",
    { class: "offer-detail-head" },
    el(
      "div",
      {},
      el(
        "div",
        { class: "offer-detail-title" },
        offer.dutyCode
          ? el("span", { class: "duty-code", text: offer.dutyCode })
          : hasInferredDetail
            ? inferredFlightLabel(inferredDetailNumbers)
            : el("span", { class: "route", text: offer.route || "Duty" }),
        offer.route && (offer.dutyCode || hasInferredDetail)
          ? el("span", { class: "route", text: offer.route })
          : null,
        offer.continent ? el("span", { class: "continent-chip", text: offer.continent }) : null
      ),
      detailPill ? el("div", { class: "inferred-pill-row" }, detailPill) : null,
      el("div", {
        class: "offer-detail-dates",
        text: formatDateRange(offer.startDate, offer.endDate)
      })
    ),
    el("div", { class: "action-row" }, expiryPill(offer), matchBadge(offer.match))
  );
  body.appendChild(head);

  const grid = el("div", { class: "offer-detail-grid" });
  const field = (label, value, wide = false) =>
    el(
      "div",
      { class: wide ? "offer-detail-field wide" : "offer-detail-field" },
      el("h5", { text: label }),
      el("p", { text: value })
    );
  const flightTimings = (offer.flightCandidates || []).filter(
    (candidate) => candidate.depTime || candidate.arrTime
  );
  const timesNode = el("div", {
    class: `flight-times${offer.flightInferred ? " inferred-flight" : ""}`
  });
  if (flightTimings.length) {
    for (const candidate of flightTimings) {
      const flightLabel = candidate.flightNumber
        ? `EK${String(candidate.flightNumber).replace(/^EK/i, "")}`
        : "Flight";
      timesNode.appendChild(
        el("div", {
          text: `${flightLabel} · ${candidate.depTime || "?"}–${candidate.arrTime || "?"}${
            candidate.depIata ? ` · ${candidate.depIata}→${candidate.arrIata}` : ""
          }${candidate.days?.length ? ` · ${candidate.days.join(", ")}` : ""}`
        })
      );
    }
    if (sourceTimes) {
      timesNode.appendChild(
        el("p", { class: "fine-print", text: `Posted times: ${sourceTimes}` })
      );
    }
    if (offer.flightNote) {
      timesNode.appendChild(el("p", { class: "fine-print", text: offer.flightNote }));
    }
    if (offer.flightInferred && offer.flightStartDate && offer.flightStartDate !== offer.startDate) {
      timesNode.appendChild(
        el("p", {
          class: "fine-print",
          text: `Flight date: ${formatDateRange(
            offer.flightStartDate,
            offer.flightStartDate
          )} (trip starts ${formatDateRange(offer.startDate, offer.startDate)}).`
        })
      );
    }
  } else if (sourceTimes) {
    timesNode.appendChild(el("div", { text: sourceTimes }));
  } else {
    timesNode.appendChild(el("div", { text: "Not stated" }));
  }
  grid.append(
    field("Wanted", wantedText, true),
    el("div", { class: "offer-detail-field" }, el("h5", { text: "Times" }), timesNode),
    field("Compensation", offer.compensation ? "Offered" : "Not stated"),
    field("Safety pilot", offer.safetyPilot ? "Yes (-A)" : "No"),
    field("Staff ID", offer.staffIdMasked || "Not shown"),
    field("Posted in group", formatPostedAt(offer.postedAt), true),
    field("Expires", expiryText),
    field("Conditions", offer.conditionsText || "None stated", true)
  );
  body.appendChild(grid);
  const layover = layoverLinks(offer);
  if (layover) body.appendChild(layover);

  if (offer.posterNote) {
    body.appendChild(
      el(
        "div",
        { class: "offer-detail-note" },
        el("h5", { text: "Poster note" }),
        el("p", { text: offer.posterNote })
      )
    );
  }

  body.appendChild(detailMatchBox(offer));
  const mutual = renderMutualMatches(offer);
  if (mutual) body.appendChild(mutual);

  const preview = el(
    "div",
    { class: "share-preview" },
    el("span", { class: "fine-print", text: "Preparing share card…" })
  );
  const shareSection = el(
    "div",
    { class: "share-section" },
    el("h5", { text: "Share card" }),
    el("p", {
      class: "fine-print",
      text: "Names and staff IDs are hidden. Only the route, dates, times and request are included."
    }),
    preview
  );
  const shareButtons = el("div", { class: "button-row" });
  const shareButton = el("button", { class: "button primary small", type: "button" }, "Share image");
  shareButton.addEventListener("click", async () => {
    shareButton.disabled = true;
    try {
      const result = await shareOfferImage(offer);
      if (result.action === "shared") toast("Share card shared.");
      else if (result.action === "downloaded") toast("Share card downloaded.");
      else if (result.action === "failed") toast("Could not create the share card.", "error");
    } catch {
      toast("Could not create the share card.", "error");
    } finally {
      shareButton.disabled = false;
    }
  });
  const downloadButton = el("button", { class: "button ghost small", type: "button" }, "Download PNG");
  downloadButton.addEventListener("click", async () => {
    downloadButton.disabled = true;
    try {
      await downloadOfferImage(offer);
      toast("Share card downloaded.");
    } catch {
      toast("Could not create the share card.", "error");
    } finally {
      downloadButton.disabled = false;
    }
  });
  const copyButton = el("button", { class: "button ghost small", type: "button" }, "Copy text");
  copyButton.addEventListener("click", async () => {
    const copied = await copyOfferText(offer);
    toast(copied ? "Share text copied." : "Could not copy the text.", copied ? undefined : "error");
  });
  shareButtons.append(shareButton, downloadButton, copyButton);
  shareSection.appendChild(shareButtons);
  body.appendChild(shareSection);

  buildOfferSharePreview(offer)
    .then((url) => {
      clear(preview);
      preview.appendChild(
        el("img", { src: url, alt: `Share card preview for offer ${offer.offerId}` })
      );
    })
    .catch(() => {
      clear(preview);
      preview.appendChild(
        el("span", {
          class: "fine-print",
          text: "Preview unavailable here. Copy text or download still works."
        })
      );
    });
}

function formatDateField(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ""))) return "";
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

async function openOfferEditor(card, offer) {
  editingOfferId = offer.offerId;
  try {
    const data = await api.get(`/api/offers/${offer.offerId}`);
    const detail = data.offer;
    if (!detail?.canEdit) throw new Error("You can only edit your own offers.");
    const targetCard =
      document.querySelector(`.offer-card[data-offer-id="${offer.offerId}"]`) || card;
    const existing = targetCard.querySelector(".offer-edit-form");
    if (existing) existing.remove();
    const form = el("form", { class: "offer-edit-form stack" });
    const start = el("input", {
      type: "text",
      value: formatDateField(detail.startDate),
      attrs: { "aria-label": "Start date", "data-date-picker": "", "data-date-range": "offer-edit", "data-date-role": "from" }
    });
    const end = el("input", {
      type: "text",
      value: formatDateField(detail.endDate),
      attrs: { "aria-label": "End date", "data-date-picker": "", "data-date-range": "offer-edit", "data-date-role": "to" }
    });
    const code = el("input", {
      type: "text",
      inputmode: "numeric",
      maxlength: "4",
      value: detail.dutyCode || "",
      attrs: { "aria-label": "Duty code" }
    });
    const route = el("input", {
      type: "text",
      value: detail.route || "",
      attrs: { "aria-label": "Ordered route" }
    });
    applyRouteMask(route);
    const category = el(
      "select",
      { attrs: { "aria-label": "Category" } },
      selectOptions(CATEGORY_OPTIONS, detail.category)
    );
    const staffId = el("input", {
      type: "text",
      inputmode: "numeric",
      maxlength: "6",
      value: detail.staffId || "",
      attrs: { "aria-label": "Staff ID" }
    });
    const wanted = el("textarea", {
      rows: "2",
      value: detail.wantedText || "",
      attrs: { "aria-label": "Wanted text" }
    });
    const conditions = el("textarea", {
      rows: "2",
      value: detail.conditionsText || "",
      attrs: { "aria-label": "Conditions" }
    });
    const timeRange = createTimeRangeField({ value: detail.times || [] });
    const fieldGrid = el("div", { class: "field-grid" });
    fieldGrid.append(
      el("label", { class: "date-field" }, "Start", start),
      el("label", { class: "date-field" }, "End", end),
      el("label", {}, "Code", code),
      el("label", {}, "Route", route),
      el("label", {}, "Category", category),
      el("label", {}, "Staff ID", staffId)
    );
    form.appendChild(fieldGrid);
    form.appendChild(el("label", {}, "Wanted text", wanted));
    form.appendChild(el("label", {}, "Conditions", conditions));
    form.appendChild(el("div", { class: "stack" }, el("span", { class: "fine-print", text: "Duty times" }), timeRange.node));
    const errorNode = el("p", { class: "form-error" });
    form.appendChild(errorNode);
    const actions = el("div", { class: "action-row" });
    const save = el("button", { class: "button primary small", type: "submit" }, "Save changes");
    actions.appendChild(save);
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
    if (detail.canDelete) {
      const remove = el("button", { class: "button danger small", type: "button" }, "Delete offer");
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        try {
          await api.del(`/api/offers/${offer.offerId}`);
          editingOfferId = null;
          toast("Offer removed.");
          await refreshMarket();
        } catch (error) {
          setFormError(errorNode, error);
          remove.disabled = false;
        }
      });
      actions.appendChild(remove);
    }
    form.appendChild(actions);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      save.disabled = true;
      setFormError(errorNode, null);
      const startValue = parseMarketDate(start.value);
      const endValue = parseMarketDate(end.value);
      if (startValue.error) {
        errorNode.textContent = startValue.error;
        save.disabled = false;
        return;
      }
      if (endValue.error) {
        errorNode.textContent = endValue.error;
        save.disabled = false;
        return;
      }
      try {
        await api.put(`/api/offers/${offer.offerId}`, {
          start_date: startValue.iso,
          end_date: endValue.iso || startValue.iso,
          duty_code: code.value.trim(),
          route: route.value.trim(),
          category: category.value,
          staffId: staffId.value.trim(),
          wantedText: wanted.value,
          conditionsText: conditions.value,
          times: timeRange.getTimes()
        });
        editingOfferId = null;
        toast("Offer saved.");
        await refreshMarket();
      } catch (error) {
        setFormError(errorNode, error);
      } finally {
        save.disabled = false;
      }
    });
    targetCard.appendChild(form);
    enhanceDatePicker(start);
    enhanceDatePicker(end);
    form.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (error) {
    editingOfferId = null;
    toast(errorText(error), "error");
  }
}
