import { api } from "./api.js";
import { clear, el, toast } from "./ui.js";

const VERSION = 1;

let state = null;
let userId = null;
let bound = false;
let hasRoster = false;
let rosterKnown = false;
let previewOnboarding = false;
let completionSent = false;
let lastVisible = 0;
let pendingUpload = null;
let lessonReset = false;
let lessonForced = false;

function storageKey() {
  return `crewsouk.onboarding.v${VERSION}.${userId || "anon"}`;
}

function defaultState() {
  return {
    version: VERSION,
    introDismissed: false,
    inviteDismissed: false,
    offerOpened: false,
    filterApplied: false,
    lessonPreviewed: false,
    lessonDismissed: false,
    savedSearch: null
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) return defaultState();
    return { ...defaultState(), ...JSON.parse(raw) };
  } catch {
    return defaultState();
  }
}

function saveState() {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(state));
  } catch {
    // Onboarding state is a convenience; never block the app on storage.
  }
}

export function initOnboarding({ user } = {}) {
  previewOnboarding = Boolean(user?.previewOnboarding);
  const nextId = String(user?.id || user?.username || "anon");
  if (userId !== nextId) {
    userId = nextId;
    state = loadState();
    hasRoster = false;
    rosterKnown = false;
    pendingUpload = null;
  }
  if (!state) state = loadState();
  if (previewOnboarding && state.lessonDismissed && !state.lessonPreviewed) {
    // A preview account may have loaded before the flag was set and had the
    // lesson auto-hidden because a roster already existed. Let them see it.
    state.lessonDismissed = false;
    saveState();
  }
  if (!bound) {
    bound = true;
    bindIntro();
    bindInvite();
    bindSavedSearch();
    bindCompare();
    bindLessonContainer();
  }
  renderIntro();
  renderInvite();
  renderRosterLesson();
  void refreshRosterPresence();
}

async function refreshRosterPresence() {
  try {
    const data = await api.get("/api/my-roster");
    setRosterPresent((data.rosters || []).some((roster) => !roster.calendarRejected));
  } catch {
    // Keep the beginner lesson hidden if the lookup is unavailable.
  }
}

export function setRosterPresent(present) {
  const next = Boolean(present);
  rosterKnown = true;
  if (next === hasRoster) {
    renderAll();
    return;
  }
  hasRoster = next;
  if (hasRoster && !previewOnboarding) {
    state.lessonDismissed = true;
    saveState();
  }
  renderAll();
}

function renderAll() {
  renderIntro();
  renderInvite();
  renderRosterLesson();
  renderUploadResult();
}

function marketVisible() {
  return !document.getElementById("view-market")?.hidden;
}

function renderIntro() {
  const intro = document.getElementById("marketIntro");
  if (!intro) return;
  const show =
    rosterKnown && (!hasRoster || previewOnboarding) && !state.introDismissed;
  intro.hidden = !show;
}

function renderInvite() {
  const invite = document.getElementById("rosterInvite");
  if (!invite) return;
  const eligible =
    rosterKnown &&
    (!hasRoster || previewOnboarding) &&
    !state.inviteDismissed &&
    (state.filterApplied || state.offerOpened);
  invite.hidden = !(eligible && marketVisible() && lastVisible > 0);
}

function bindIntro() {
  const intro = document.getElementById("marketIntro");
  if (!intro) return;
  intro.addEventListener("click", (event) => {
    const action = event.target.closest("[data-intro-action]")?.dataset.introAction;
    if (!action) return;
    if (action === "dismiss") {
      state.introDismissed = true;
      saveState();
      renderIntro();
      return;
    }
    window.dispatchEvent(
      new CustomEvent("crewsouk:focus-market-filter", { detail: { target: action } })
    );
  });
}

function bindInvite() {
  document.getElementById("rosterInviteOpen")?.addEventListener("click", () => {
    window.__marketScrollReturn = { y: window.scrollY, offerId: state.lastOfferId || null };
    state.lessonDismissed = false;
    lessonReset = false;
    saveState();
    renderRosterLesson();
    window.dispatchEvent(new CustomEvent("crewsouk:navigate", { detail: { view: "roster" } }));
    setTimeout(() => {
      const lesson = document.getElementById("rosterLesson");
      if (lesson && !lesson.hidden) {
        lesson.scrollIntoView({
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
          block: "start"
        });
      }
    }, 200);
  });
  document.getElementById("rosterInviteDismiss")?.addEventListener("click", () => {
    state.inviteDismissed = true;
    saveState();
    renderInvite();
  });
}

function bindSavedSearch() {
  document.getElementById("savedSearchChip")?.addEventListener("click", () => {
    if (!state.savedSearch) return;
    window.dispatchEvent(
      new CustomEvent("crewsouk:apply-saved-search", {
        detail: { filters: state.savedSearch.filters, label: state.savedSearch.label }
      })
    );
    markSavedSearchReopened();
  });
  document.getElementById("savedSearchForget")?.addEventListener("click", () => {
    state.savedSearch = null;
    saveState();
    const wrap = document.getElementById("savedSearch");
    if (wrap) wrap.hidden = true;
    toast("Saved search forgotten.");
  });
}

function bindCompare() {
  document.getElementById("marketCompareDismiss")?.addEventListener("click", () => {
    const note = document.getElementById("marketCompareNote");
    if (note) note.hidden = true;
  });
}

function bindLessonContainer() {
  const container = document.getElementById("rosterLesson");
  if (!container) return;
  container.addEventListener("click", (event) => {
    const preview = event.target.closest("#lessonPreview");
    if (preview) {
      state.lessonPreviewed = true;
      saveState();
      revealLessonPreview();
      return;
    }
    if (event.target.closest("#lessonChooseFile")) {
      document.getElementById("personalImages")?.click();
      return;
    }
    if (event.target.closest("#lessonBack")) {
      state.lessonDismissed = true;
      lessonForced = false;
      saveState();
      window.dispatchEvent(new CustomEvent("crewsouk:navigate", { detail: { view: "market" } }));
      const restore = window.__marketScrollReturn;
      window.dispatchEvent(
        new CustomEvent("crewsouk:restore-market-scroll", {
          detail: restore ? { y: restore.y, offerId: restore.offerId } : null
        })
      );
    }
  });
  const result = document.getElementById("rosterUploadResult");
  result?.addEventListener("click", (event) => {
    if (event.target.closest("#lessonUploadRetry")) {
      document.getElementById("personalImages")?.click();
      return;
    }
    if (event.target.closest("#lessonUploadCalendarRetry")) {
      document.getElementById("personalImages")?.click();
      return;
    }
    if (event.target.closest("#lessonUploadRefresh")) {
      pendingUpload = null;
      document.getElementById("refreshRoster")?.click();
      return;
    }
    if (event.target.closest("#lessonUploadResultCompare")) {
      compareWithMarket();
      return;
    }
    if (event.target.closest("#lessonUploadResultMarket")) {
      window.dispatchEvent(new CustomEvent("crewsouk:navigate", { detail: { view: "market" } }));
    }
  });
}

function revealLessonPreview() {
  const card = document.getElementById("lessonPreviewCard");
  const invite = document.getElementById("lessonInvite");
  const button = document.getElementById("lessonPreview");
  if (card) card.hidden = false;
  if (invite) invite.hidden = false;
  if (button) button.hidden = true;
  if (card && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    card.animate?.(
      [
        { opacity: 0, transform: "translateY(-8px)" },
        { opacity: 1, transform: "none" }
      ],
      { duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
    );
  }
}

export function replayRosterLesson() {
  state.lessonDismissed = false;
  lessonReset = true;
  lessonForced = true;
  saveState();
  renderRosterLesson({ force: true });
  const lesson = document.getElementById("rosterLesson");
  lesson?.scrollIntoView({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    block: "start"
  });
}

export function renderRosterLesson({ force = false } = {}) {
  const container = document.getElementById("rosterLesson");
  if (!container) return;
  const show =
    force ||
    lessonForced ||
    (rosterKnown && (!hasRoster || previewOnboarding) && !state.lessonDismissed);
  if (!show) {
    container.hidden = true;
    clear(container);
    return;
  }
  container.hidden = false;
  if (!container.dataset.ready || force) buildLesson(container);
  const previewed = state.lessonPreviewed && !lessonReset;
  const card = document.getElementById("lessonPreviewCard");
  const invite = document.getElementById("lessonInvite");
  const button = document.getElementById("lessonPreview");
  if (card) card.hidden = !previewed;
  if (invite) invite.hidden = !previewed;
  if (button) button.hidden = previewed;
  lessonReset = false;
}

function buildLesson(container) {
  clear(container);
  container.dataset.ready = "1";
  container.appendChild(
    el(
      "div",
      { class: "roster-lesson-head" },
      el("p", { class: "eyebrow", text: "Example" }),
      el("h3", { text: "From screenshot to duty list" })
    )
  );
  const sample = el("div", { class: "roster-lesson-sample" });
  sample.appendChild(
    el(
      "div",
      { class: "roster-sample-crop", attrs: { "aria-label": "Example roster screenshot" } },
      el("span", { class: "roster-sample-label", text: "Example roster" }),
      el("img", {
        class: "roster-sample-image",
        src: "/img/icon-legend/rosterexample.webp",
        alt: "Example roster calendar screenshot",
        width: "813",
        height: "822",
        loading: "lazy",
        decoding: "async"
      })
    )
  );
  sample.appendChild(
    el(
      "p",
      { class: "roster-lesson-step" },
      el("strong", { text: "A. " }),
      "Choose a roster image. The example is shown as selected."
    )
  );
  sample.appendChild(
    el(
      "button",
      { class: "button secondary small", type: "button", id: "lessonPreview" },
      "Preview extracted duty"
    )
  );
  container.appendChild(sample);

  const preview = el("div", { class: "roster-lesson-preview", id: "lessonPreviewCard", hidden: true });
  preview.appendChild(
    el(
      "p",
      { class: "roster-lesson-step" },
      el("strong", { text: "B. " }),
      "Review what was read."
    )
  );
  const exampleDuties = [
    { code: "237", route: "BOS", dates: "05/12/2026 – 08/12/2026" },
    { code: "SIM", dates: "11/12/2026" },
    { code: "SIM", dates: "12/12/2026" },
    { code: "209", route: "ATH EWR ATH", dates: "15/12/2026 – 20/12/2026" },
    { code: "235", route: "ORD", dates: "24/12/2026 – 27/12/2026" }
  ];
  const dutyList = el("div", { class: "roster-lesson-duties" });
  for (const example of exampleDuties) {
    dutyList.appendChild(
      el(
        "div",
        { class: "example-duty-card" },
        el(
          "div",
          { class: "example-duty-top" },
          el("span", { class: "duty-code", text: example.code }),
          example.route ? el("span", { class: "route", text: example.route }) : null
        ),
        el("div", { class: "example-duty-dates", text: example.dates })
      )
    );
  }
  preview.appendChild(dutyList);
  preview.appendChild(
    el("p", {
      class: "fine-print",
      text: "Unclear dates or codes can be corrected before you rely on a match."
    })
  );
  container.appendChild(preview);

  const invite = el("div", { class: "roster-lesson-invite", id: "lessonInvite", hidden: true });
  invite.appendChild(el("p", { class: "roster-lesson-invite-title", text: "Try it with your roster" }));
  invite.appendChild(
    el("p", {
      class: "fine-print",
      text: "Choose a roster image, then check the duties before saving."
    })
  );
  invite.appendChild(
    el(
      "div",
      { class: "button-row" },
      el(
        "button",
        { class: "button primary small", type: "button", id: "lessonChooseFile" },
        "Choose my roster image"
      ),
      el("button", { class: "text-button", type: "button", id: "lessonBack" }, "Back to Market")
    )
  );
  container.appendChild(invite);
}

export function notifyRosterUploaded(result = {}) {
  if (result.calendarRejected) {
    pendingUpload = { calendarRejected: true };
    rosterKnown = true;
    renderAll();
    return;
  }
  pendingUpload = {
    failed: Boolean(result.failed),
    needsReview: Boolean(result.needsReview),
    timedOut: Boolean(result.timedOut)
  };
  if (!result.failed || result.timedOut) {
    hasRoster = true;
    rosterKnown = true;
    lessonForced = false;
    state.lessonDismissed = true;
    saveState();
    if (!result.timedOut) void finishPreviewOnboarding();
  }
  renderAll();
}

function renderUploadResult() {
  const container = document.getElementById("rosterUploadResult");
  if (!container) return;
  clear(container);
  if (!pendingUpload) return;
  if (!hasRoster && !pendingUpload.calendarRejected) return;
  if (pendingUpload.calendarRejected) {
    const rejected = el(
      "div",
      { class: "roster-upload-result is-warning" },
      el("strong", { text: "That screenshot is not a calendar" }),
      el("p", {
        class: "fine-print",
        text: "Private rosters must come from the calendar view of your roster app. No duties were read, so nothing can be matched yet."
      }),
      el("p", {
        class: "fine-print",
        text: "Open the calendar view, include the month header, then upload that screenshot."
      })
    );
    rejected.appendChild(
      el(
        "div",
        { class: "button-row" },
        el(
          "button",
          { class: "button primary small", type: "button", id: "lessonUploadCalendarRetry" },
          "Try again with a calendar"
        )
      )
    );
    container.appendChild(rejected);
    return;
  }
  if (pendingUpload.timedOut) {
    const pending = el(
      "div",
      { class: "roster-upload-result" },
      el("strong", { text: "Roster is still processing" }),
      el("p", {
        class: "fine-print",
        text: "It will appear here when the local scanner is done. You can keep using the Market."
      })
    );
    pending.appendChild(
      el(
        "div",
        { class: "button-row" },
        el(
          "button",
          { class: "button secondary small", type: "button", id: "lessonUploadRefresh" },
          "Check again"
        )
      )
    );
    container.appendChild(pending);
    return;
  }
  if (pendingUpload.failed) {
    const warning = el(
      "div",
      { class: "roster-upload-result is-warning" },
      el("strong", { text: "Roster could not be read" }),
      el("p", {
        class: "fine-print",
        text: "Check the image below, or choose a clearer screenshot. Nothing was matched and no dates were guessed."
      })
    );
    warning.appendChild(
      el(
        "div",
        { class: "button-row" },
        el(
          "button",
          { class: "button secondary small", type: "button", id: "lessonUploadRetry" },
          "Choose a clearer image"
        )
      )
    );
    container.appendChild(warning);
    return;
  }
  const card = el("div", { class: "roster-upload-result" });
  card.appendChild(
    el("strong", {
      text: pendingUpload.needsReview ? "Roster saved — check the parsed duties" : "Roster saved"
    })
  );
  card.appendChild(
    el("p", {
      class: "fine-print",
      text: "Only you can see it. Date-fit labels now compare market offers with these duties."
    })
  );
  const actions = el("div", { class: "button-row" });
  const search = state.savedSearch || (state.lastFilters ? { filters: state.lastFilters } : null);
  if (search) {
    actions.appendChild(
      el(
        "button",
        { class: "button secondary small", type: "button", id: "lessonUploadResultCompare" },
        "Compare with my Market search"
      )
    );
  }
  actions.appendChild(
    el(
      "button",
      { class: "button ghost small", type: "button", id: "lessonUploadResultMarket" },
      "Back to Market"
    )
  );
  card.appendChild(actions);
  container.appendChild(card);
}

function compareWithMarket() {
  const search = state.savedSearch || (state.lastFilters ? { filters: state.lastFilters } : null);
  window.dispatchEvent(new CustomEvent("crewsouk:navigate", { detail: { view: "market" } }));
  if (search) {
    window.dispatchEvent(
      new CustomEvent("crewsouk:apply-saved-search", {
        detail: { filters: search.filters, label: search.label }
      })
    );
  }
  const note = document.getElementById("marketCompareNote");
  if (note) note.hidden = false;
}

export function marketStateChanged({ hasFilters, label, visible, total, snapshot } = {}) {
  if (!state) return;
  lastVisible = Number(visible) || 0;
  state.lastFilters = hasFilters ? snapshot : null;
  if (hasFilters && !state.filterApplied) {
    state.filterApplied = true;
    state.introDismissed = true;
    saveState();
    renderIntro();
  }
  renderInvite();
  if (hasFilters && visible > 0) void finishPreviewOnboarding();
}

async function finishPreviewOnboarding() {
  if (!previewOnboarding || completionSent) return;
  completionSent = true;
  try {
    await api.post("/api/onboarding/complete");
    previewOnboarding = false;
    renderAll();
  } catch (error) {
    if (error?.status >= 400 && error?.status < 500) return;
    completionSent = false;
  }
}

export function markOfferOpened(offerId) {
  if (!state) return;
  state.offerOpened = true;
  state.lastOfferId = offerId || null;
  saveState();
  renderInvite();
}

export function getSavedSearch() {
  return state?.savedSearch || null;
}

export function saveSavedSearch(filters, label) {
  if (!state || !filters) return null;
  state.savedSearch = {
    filters,
    label: label || "saved",
    lastCheckedAt: new Date().toISOString()
  };
  saveState();
  toast("Search saved for next time.");
  return state.savedSearch;
}

export function markSavedSearchReopened() {
  if (!state?.savedSearch) return;
  state.savedSearch.lastCheckedAt = new Date().toISOString();
  saveState();
  const badge = document.getElementById("savedSearchNew");
  if (badge) badge.hidden = true;
}

