import { api } from "./api.js";
import { toast } from "./ui.js";

const ARC_PATHS = {
  "0:1": "M 300 168 C 228 206 180 266 166 306",
  "1:0": "M 166 306 C 180 266 228 206 300 168",
  "1:2": "M 232 386 C 306 432 388 432 462 386",
  "2:1": "M 462 386 C 388 432 306 432 232 386",
  "2:0": "M 488 302 C 512 238 424 174 348 148",
  "0:2": "M 348 148 C 424 174 512 238 488 302"
};

// Midpoint of each handover arc, where the numbered step badge sits.
const ARC_STEP_POS = {
  "1:0": { x: 211, y: 236 },
  "2:1": { x: 347, y: 418 },
  "0:2": { x: 455, y: 211 }
};

let myDuties = [];
let watches = [];
let lastSelectedIds = [];
let desiredIds = null;
let lastGoal = null;
let lastMode = "nearby";
let lastSearch = null;
let lastCriteriaSignature = null;
let searchTimer = null;
let interacted = false;
let loadedSignature = null;
let dutiesLoading = false;
let dutiesReady = false;
let searched = false;
let loading = false;
let lastResults = [];
let lastPending = [];
let lastPlans = [];
let planLoadToken = 0;
let lastDiagnostics = null;
let currentFreeze = null;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return char;
    }
  });
}

function shortDate(iso) {
  if (!iso) return "";
  const date = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return String(iso).slice(0, 10);
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC"
  }).format(date);
}

function rangeText(start, end) {
  if (!start) return "Dates TBC";
  const from = shortDate(start);
  const to = shortDate(end || start);
  return from && to && from !== to ? `${from} – ${to}` : from || to;
}

function planeIcon() {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M17.8 19.2 16 11l3.5-3.5a2.1 2.1 0 0 0-3-3L13 8 4.8 6.2a1 1 0 0 0-.9 1.6l4.6 4.6-3 3-2.3-.4a1 1 0 0 0-.9 1.6l2.3 2.3 2.3 2.3a1 1 0 0 0 1.6-.9l-.4-2.3 3-3 4.6 4.6a1 1 0 0 0 1.6-.9Z"/></svg>';
}

function nodeAvatar(node) {
  if (node.mine) return "<span>ME</span>";
  const staff = String(node.staffId || "");
  const initials = staff && !staff.includes("•") ? staff.slice(-2) : "FO";
  return `<span>${escapeHtml(initials)}</span>`;
}

function checkedDutyIds() {
  return [...document.querySelectorAll("#chainDutyOptions input[type='checkbox']:checked")]
    .map((input) => Number(input.dataset.dutyId))
    .filter(Number.isInteger);
}

function goalFromForm() {
  const open = Boolean(document.getElementById("chainGoalOpen")?.checked);
  const route = String(document.getElementById("chainGoalRoute")?.value || "").trim().toUpperCase();
  const types = [];
  if (!open && document.getElementById("chainGoalEurope")?.checked) types.push("EUROPE");
  if (!open && document.getElementById("chainGoalFreighter")?.checked) types.push("FREIGHTER");
  if (!open && document.getElementById("chainGoalUnitedStates")?.checked) types.push("UNITED_STATES");
  if (!open && document.getElementById("chainGoalEast")?.checked) types.push("EAST");
  const from = String(document.getElementById("chainGoalFrom")?.value || "");
  const to = String(document.getElementById("chainGoalTo")?.value || "");
  const dates = from || to ? [{ start: from || to, end: to || from }] : [];
  return {
    open,
    routes: open ? [] : /^[A-Z]{3}$/.test(route) ? [route] : [],
    types: open ? [] : types,
    text: "",
    dates
  };
}

function currentMode() {
  if (currentFreeze?.active) return "same";
  return document.getElementById("chainGoalMode")?.value === "same" ? "same" : "nearby";
}

function applyModeUi() {
  const mode = currentMode();
  const select = document.getElementById("chainGoalMode");
  const badge = document.getElementById("chainModeBadge");
  const note = document.getElementById("chainModeNote");
  if (select) {
    select.value = mode;
    select.disabled = Boolean(currentFreeze?.active);
  }
  if (badge) {
    badge.textContent = mode === "same" ? "Same dates only" : "Nearby ±1 day";
  }
  if (note) {
    note.textContent = currentFreeze?.active
      ? "Roster freeze is active: same start and end dates are forced. Nearby variance is disabled."
      : "Start dates and end dates may vary by at most one day across the three duties. If the roster freeze becomes active, same dates are forced.";
  }
}

function populateWatches() {
  const select = document.getElementById("chainWatch");
  if (!select) return;
  const current = select.value;
  select.innerHTML =
    '<option value="">No watch</option>' +
    watches
      .map((watch, index) => {
        const label = watch.label || `${watch.route || "Any route"}${watch.startDate ? ` · ${watch.startDate}${watch.endDate && watch.endDate !== watch.startDate ? ` → ${watch.endDate}` : ""}` : ""}`;
        return `<option value="${index}">${escapeHtml(label)}</option>`;
      })
      .join("");
  if (current) select.value = current;
}

function applyWatchSelection() {
  const select = document.getElementById("chainWatch");
  const index = Number(select?.value);
  const watch = Number.isInteger(index) ? watches[index] : null;
  if (!watch) return;
  if (watch.route) {
    const route = String(watch.route).toUpperCase().match(/[A-Z]{3}/)?.[0] || "";
    const routeInput = document.getElementById("chainGoalRoute");
    if (routeInput && route) routeInput.value = route;
  }
  const from = document.getElementById("chainGoalFrom");
  const to = document.getElementById("chainGoalTo");
  if (from) from.value = watch.startDate || "";
  if (to) to.value = watch.endDate || "";
  const freighter = document.getElementById("chainGoalFreighter");
  if (freighter) freighter.checked = Boolean(watch.freighter);
  for (const id of ["chainGoalEurope", "chainGoalUnitedStates", "chainGoalEast"]) {
    const chip = document.getElementById(id);
    if (chip) chip.checked = false;
  }
}

function updateAnchorHint() {
  const hint = document.getElementById("chainAnchorHint");
  const button = document.getElementById("chainFind");
  const count = checkedDutyIds().length;
  if (button) button.disabled = loading || !myDuties.length || count === 0;
  if (!hint) return;
  if (!myDuties.length) {
    hint.textContent = "Select at least one flight duty to offer in My roster.";
    return;
  }
  hint.textContent =
    count === 0
      ? "Select at least one duty you are willing to give."
      : `${count} dut${count === 1 ? "y" : "ies"} selected · each search takes exactly one duty off your roster.`;
}

function renderMyDuties() {
  const box = document.getElementById("chainDutyOptions");
  if (!box) return;
  if (!myDuties.length) {
    box.innerHTML =
      '<p class="chain-anchor-empty">No selected flight duties with complete dates. Open <a href="#roster">My roster</a> and mark the duties you are willing to offer.</p>';
    updateAnchorHint();
    return;
  }
  const known = new Set(myDuties.map((duty) => Number(duty.id)));
  const source = desiredIds !== null ? desiredIds : lastSelectedIds;
  const keep = source.length
    ? source.map(Number).filter((id) => known.has(id))
    : desiredIds !== null
      ? []
      : myDuties.map((duty) => Number(duty.id));
  const keepSet = new Set(keep);
  box.innerHTML = myDuties
    .map(
      (duty) => `
      <label class="chain-duty-option${keepSet.has(Number(duty.id)) ? " is-selected" : ""}">
        <input type="checkbox" data-duty-id="${Number(duty.id)}" ${keepSet.has(Number(duty.id)) ? "checked" : ""} />
        <span class="chains-checkmark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.2 4.2L19 6.8"/></svg></span>
        <span class="chain-duty-copy">
          <strong>${escapeHtml(duty.route || duty.dutyCode || "Flight duty")}</strong>
          <small>${escapeHtml(rangeText(duty.startDate, duty.endDate))} · Duty ${escapeHtml(duty.dutyCode || "—")}</small>
        </span>
      </label>
    `
    )
    .join("");
  box.querySelectorAll("input[type='checkbox']").forEach((input) => {
    input.addEventListener("change", () => {
      input.closest(".chain-duty-option")?.classList.toggle("is-selected", input.checked);
      desiredIds = checkedDutyIds();
      updateAnchorHint();
    });
  });
  updateAnchorHint();
}

async function loadMyDuties({ force = false } = {}) {
  if (dutiesLoading) return;
  // After the first successful load, polling and view switches must not refetch
  // or blank the picker; only an explicit chains-tab activation forces a reload.
  if (!force && dutiesReady) return;
  dutiesLoading = true;
  const box = document.getElementById("chainDutyOptions");
  if (box && (!dutiesReady || box.dataset.ready !== "1")) {
    box.innerHTML = '<p class="chain-anchor-loading">Loading your selected roster duties…</p>';
  }
  try {
    const [data, watchData, freezeData] = await Promise.all([
      api.get("/api/my-roster"),
      api.get("/api/watchlist").catch(() => null),
      api.get("/api/freeze").catch(() => null)
    ]);
    myDuties = [];
    for (const roster of Array.isArray(data?.rosters) ? data.rosters : []) {
      if (roster.archived) continue;
      for (const duty of roster.duties || []) {
        if (!duty.selected || duty.category !== "flight") continue;
        if (!duty.startDate || !duty.endDate) continue;
        if (duty.datePrecision !== "full" || duty.uncertain) continue;
        myDuties.push(duty);
      }
    }
    myDuties.sort((a, b) => String(a.startDate || "").localeCompare(String(b.startDate || "")));
    watches = Array.isArray(watchData?.watches) ? watchData.watches : [];
    currentFreeze = freezeData?.freeze || null;
    applyModeUi();
    // Avoid re-rendering the duty picker on every poll when nothing changed.
    const signature = JSON.stringify({
      duties: myDuties.map((duty) => [Number(duty.id), duty.startDate, duty.endDate, duty.dutyCode]),
      watches,
      freeze: currentFreeze?.active || false
    });
    if (signature !== loadedSignature || !box || box.dataset.ready !== "1") {
      loadedSignature = signature;
      populateWatches();
      renderMyDuties();
      if (box) box.dataset.ready = "1";
    }
    dutiesReady = true;
  } catch (error) {
    if (box) {
      box.innerHTML = `<p class="chain-anchor-empty">Could not load your roster. ${escapeHtml(error?.message || "Try again.")}</p>`;
    }
    updateAnchorHint();
  } finally {
    dutiesLoading = false;
  }
}

function renderLoading() {
  const list = document.getElementById("chainsList");
  if (!list) return;
  const mode = currentMode();
  list.innerHTML = `
    <div class="chain-empty chain-loading">
      <div class="chain-loading-orbit" aria-hidden="true"><span></span><span></span><span></span></div>
      <p class="chains-eyebrow">Mapping the ${mode === "same" ? "same dates" : "nearby dates"}</p>
      <h3>Finding ${mode === "same" ? "same-date" : "nearby-date"} bridge plans…</h3>
      <p>Checking each selected duty against the market and your remaining roster.</p>
    </div>
  `;
}

function renderDiagnostics(diagnostics) {
  if (!diagnostics) return "";
  const precision = diagnostics.datePrecision || {};
  const owner = diagnostics.owner || {};
  const rejections = diagnostics.rejections || {};
  const anchors = Array.isArray(diagnostics.anchors) ? diagnostics.anchors : [];
  return `
    <details class="chain-insight">
      <summary>Technical details</summary>
      <div class="chain-insight-grid">
        <p><strong>${diagnostics.uniqueOffers ?? diagnostics.candidateOffers ?? 0}</strong> unique offers · <strong>${diagnostics.goalMatches ?? 0}</strong> touch your request · <strong>${diagnostics.activeOffers ?? 0}</strong> active in total</p>
        <p><strong>${diagnostics.candidateOffers ?? 0}</strong> after the date cutoff · <strong>${diagnostics.beforeMinimum ?? 0}</strong> before it · owner: <strong>${owner.yours ?? 0}</strong> yours, <strong>${owner.unknown ?? 0}</strong> unknown, <strong>${owner.others ?? 0}</strong> others</p>
        <p>Date precision: <strong>${precision.full ?? 0}</strong> full, <strong>${precision.ambiguous ?? 0}</strong> month-day/day-only</p>
        ${anchors
          .map(
            (anchor) =>
              `<p>${escapeHtml(anchor.route || "Your duty")} ${escapeHtml(
                rangeText(anchor.startDate, anchor.endDate)
              )}: <strong>${anchor.sameDateOffers}</strong> exact, <strong>${anchor.nearbyOffers}</strong> ±1 day, <strong>${anchor.goalMatches}</strong> goal matches</p>`
          )
          .join("")}
        <p>Rejections: <strong>${rejections.dateModeOffers ?? rejections.dateMode ?? 0}</strong> offers outside the date tolerance, <strong>${rejections.roster ?? 0}</strong> your roster, <strong>${rejections.noMatch ?? 0}</strong> request, <strong>${rejections.openLoop ?? 0}</strong> open loop</p>
      </div>
    </details>
  `;
}

function renderEmpty(searchedNow = searched) {
  const list = document.getElementById("chainsList");
  if (!list) return;
  const mode = currentMode();
  list.innerHTML = `
    <div class="chain-empty">
      <div class="chain-empty-orbit" aria-hidden="true"><span></span><span></span><span></span></div>
      <p class="chains-eyebrow">${searchedNow ? "No bridge plan found" : "Your search"}</p>
      <h3>${searchedNow ? `No ${mode === "same" ? "same-date" : "nearby-date"} chains for this search` : "Anchor a chain on your duty"}</h3>
      <p>${
        searchedNow
          ? lastDiagnostics?.reason
            ? escapeHtml(lastDiagnostics.reason)
            : `Try another duty, widen the route or type request, or tick Open to anything. ${
                mode === "same"
                  ? "Same-date mode requires exact start and end dates."
                  : "Nearby mode allows start and end dates to differ by at most one day across the three duties."
              }`
          : "Pick the duty you are willing to give and the target you want. We find a bridge duty you can acquire first, then trade it for your target in a second swap."
      }</p>
      ${searchedNow ? renderDiagnostics(lastDiagnostics) : ""}
    </div>
  `;
}

function renderLocked() {
  const list = document.getElementById("chainsList");
  if (!list) return;
  list.innerHTML = `
    <div class="chain-locked">
      <p class="chains-eyebrow">Membership</p>
      <h3>Chains are a membership feature</h3>
      <p>Activate your CrewSouk membership to explore two-swap bridge plans.</p>
      <a class="button primary small" href="#settings">Open membership</a>
    </div>
  `;
}

function renderError(message) {
  const list = document.getElementById("chainsList");
  if (!list) return;
  list.innerHTML = `
    <div class="chain-empty">
      <p class="chains-eyebrow">Could not load</p>
      <h3>The bridge plan is out of range</h3>
      <p>${escapeHtml(message || "Try the search again.")}</p>
      <button class="button primary small" type="button" id="chainsRetry">Try again</button>
    </div>
  `;
  document.getElementById("chainsRetry")?.addEventListener("click", () => {
    void runSearch(lastSelectedIds, lastGoal, true);
  });
}

function statusLabel(status) {
  if (status === "fit") return "Fits their request";
  if (status === "possible") return "Possible fit";
  if (status === "open") return "Open to anything";
  if (status === "ambiguous") return "Request unclear";
  return "Check";
}

function interestLabel(status) {
  if (status === "interested") return "Interested";
  if (status === "requested") return "Asked — waiting";
  if (status === "declined") return "Declined";
  if (status === "expired") return "Expired — ask again";
  return "Not asked yet";
}

function swapStepCard(swap) {
  if (!swap) return "";
  const cp = swap.counterpart || {};
  const bridge = swap.kind === "bridge";
  return `
    <div class="chain-step-card${bridge ? " chain-step-card--bridge" : " chain-step-card--target"}">
      <span class="chain-step-num">${swap.step}</span>
      <div class="chain-step-main">
        <p class="chain-step-title">Swap ${swap.step} · you ↔ ${escapeHtml(cp.label || "pilot")}${swap.interest?.conditional ? " (conditional)" : ""}</p>
        <div class="chain-step-exchange">
          <span class="chain-step-side"><em>You give</em><strong>${escapeHtml(swap.youGive?.route || "Duty")}</strong><small>${escapeHtml(rangeText(swap.youGive?.startDate, swap.youGive?.endDate))}</small></span>
          <span class="chain-step-swap" aria-hidden="true">⇄</span>
          <span class="chain-step-side"><em>You get</em><strong>${escapeHtml(swap.youReceive?.route || "Duty")}</strong><small>${escapeHtml(rangeText(swap.youReceive?.startDate, swap.youReceive?.endDate))}${bridge ? " · bridge" : ""}</small></span>
        </div>
        <p class="chain-step-note">${escapeHtml(cp.label || "Pilot")}: ${escapeHtml(statusLabel(swap.preference?.status).toLowerCase())} · ${escapeHtml(swap.roster?.label || "roster not checked")} · Interest: ${escapeHtml(interestLabel(swap.interest?.status))}</p>
      </div>
    </div>`;
}

function blockersBlock(result) {
  const blockers = Array.isArray(result.blockers) ? result.blockers : [];
  if (!blockers.length) {
    return `<div class="chain-blockers is-clear"><p>No open blockers. Both swaps still have to be submitted on the company platform.</p></div>`;
  }
  return `<div class="chain-blockers">${blockers
    .map(
      (blocker) =>
        `<p class="chain-blocker chain-blocker--${escapeHtml(blocker.type)}">${escapeHtml(blocker.message)}</p>`
    )
    .join("")}</div>`;
}

function actionButtons(result) {
  const buttons = [];
  const planAttrs = `data-plan-id="${result.planId ?? ""}" data-version="${result.planVersion ?? ""}"`;
  const s1 = result.swaps?.[0];
  const s2 = result.swaps?.[1];
  if (s1 && !["interested", "requested", "declined"].includes(s1.interest?.status)) {
    buttons.push(
      s1.counterpart?.staffKnown === false
        ? `<button class="chain-action" type="button" disabled title="Find the staff number in the company app before asking.">Find staff number on the company app</button>`
        : `<button class="chain-action" type="button" data-ask-step="1" ${planAttrs}>Ask ${escapeHtml(s1.counterpart?.label || "bridge pilot")} about swap 1</button>`
    );
  }
  if (s2 && !["interested", "requested", "declined"].includes(s2.interest?.status)) {
    buttons.push(
      s2.counterpart?.staffKnown === false
        ? `<button class="chain-action" type="button" disabled title="Find the staff number in the company app before asking.">Find staff number on the company app</button>`
        : `<button class="chain-action" type="button" data-ask-step="2" ${planAttrs}>Ask ${escapeHtml(s2.counterpart?.label || "target pilot")} about swap 2</button>`
    );
  }
  if (result.planId && result.planPhase === "swap1_submitted") {
    buttons.push(
      `<button class="chain-action" type="button" data-progress-step="1" data-progress-status="completed" ${planAttrs}>Record swap 1 as completed</button>`
    );
  } else if (result.planId && result.planPhase === "swap1_completed") {
    if (result.progress?.swap2?.status !== "submitted") {
      buttons.push(
        `<button class="chain-action chain-action--quiet" type="button" data-progress-step="2" data-progress-status="submitted" ${planAttrs}>Record swap 2 as submitted</button>`
      );
    }
    buttons.push(
      `<button class="chain-action" type="button" data-progress-step="2" data-progress-status="completed" ${planAttrs}>Record swap 2 as completed</button>`
    );
    buttons.push(
      `<button class="chain-action chain-action--quiet" type="button" data-progress-step="2" data-progress-status="unavailable" ${planAttrs}>Mark swap 2 unavailable</button>`
    );
    if (result.bridgeRosterDutyId || result.bridgeHoldState === "matched") {
      buttons.push(
        `<button class="chain-action" type="button" data-anchor-bridge ${planAttrs}>Find another swap for my ${escapeHtml(result.bridge?.route || "bridge")} duty</button>`
      );
    }
  } else if (result.planId) {
    buttons.push(
      `<button class="chain-action chain-action--quiet" type="button" data-progress-step="1" data-progress-status="submitted" ${planAttrs}>Record swap 1 as submitted</button>`
    );
  }
  return buttons.length ? `<div class="chain-actions-row">${buttons.join("")}</div>` : "";
}

function routeTag(snapshot) {
  const codes = (snapshot?.routeCodes || []).map(String).filter(Boolean);
  const destination = codes.filter((code) => code !== "DXB" && code !== "DWC").pop();
  if (destination) return destination.slice(0, 4);
  const parts = String(snapshot?.route || "")
    .split(/[–-]/)
    .map((part) => part.trim())
    .filter(Boolean);
  return (parts[parts.length - 1] || "?").slice(0, 4);
}

function doubleRopeVisual(result, index) {
  const b = result.bridge || {};
  const t = result.target || {};
  const o = result.original || {};
  const p1 = result.swaps?.[0]?.counterpart || {};
  const p2 = result.swaps?.[1]?.counterpart || {};
  const id = `rope-${index}`;
  const tag = (snapshot) => escapeHtml(routeTag(snapshot));
  return `
    <div class="chain-ropes" aria-hidden="true">
      <svg viewBox="0 0 640 420" class="chain-ropes-svg">
        <defs>
          <linearGradient id="${id}-gold" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#f3d488" /><stop offset="1" stop-color="#e7a94b" />
          </linearGradient>
          <linearGradient id="${id}-teal" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#8fdce6" /><stop offset="1" stop-color="#2f93a4" />
          </linearGradient>
        </defs>
        <path id="${id}-r1a" class="rope rope--bridge" d="M 505 92 C 400 92 300 140 150 210" />
        <path class="rope rope--bridge rope--strand" d="M 505 104 C 402 108 305 156 154 220" />
        <path id="${id}-r2a" class="rope rope--target" d="M 150 210 C 300 270 400 328 505 328" />
        <path class="rope rope--target rope--strand" d="M 154 220 C 305 282 402 340 505 340" />
        <g class="rope-token rope-token--bridge">
          <circle r="15" />
          <text text-anchor="middle" dominant-baseline="central">${tag(b)}</text>
          <animateMotion dur="7s" repeatCount="indefinite" keyPoints="0;1" keyTimes="0;1" calcMode="linear"><mpath href="#${id}-r1a" /></animateMotion>
        </g>
        <g class="rope-token rope-token--target">
          <circle r="15" />
          <text text-anchor="middle" dominant-baseline="central">${tag(t)}</text>
          <animateMotion dur="7s" begin="0.8s" repeatCount="indefinite" keyPoints="1;0" keyTimes="0;1" calcMode="linear"><mpath href="#${id}-r2a" /></animateMotion>
        </g>
        <g class="rope-token rope-token--outgoing">
          <circle r="14" />
          <text text-anchor="middle" dominant-baseline="central">${tag(o)}</text>
          <animateMotion dur="7s" begin="1.6s" repeatCount="indefinite" keyPoints="1;0" keyTimes="0;1" calcMode="linear"><mpath href="#${id}-r1a" /></animateMotion>
        </g>
        <g class="rope-token rope-token--handoff">
          <circle r="12" />
          <text text-anchor="middle" dominant-baseline="central">${tag(b)}</text>
          <animateMotion dur="7s" begin="3.5s" repeatCount="indefinite" keyPoints="0;1" keyTimes="0;1" calcMode="linear"><mpath href="#${id}-r2a" /></animateMotion>
        </g>
        <g class="rope-anchor rope-anchor--you"><circle cx="150" cy="210" r="34" /><text x="150" y="210" text-anchor="middle" dominant-baseline="central">YOU</text></g>
        <g class="rope-anchor rope-anchor--p1"><circle cx="505" cy="92" r="26" /><text x="505" y="92" text-anchor="middle" dominant-baseline="central">P1</text></g>
        <g class="rope-anchor rope-anchor--p2"><circle cx="505" cy="328" r="26" /><text x="505" y="328" text-anchor="middle" dominant-baseline="central">P2</text></g>
        <text class="rope-label rope-label--bridge" x="322" y="70" text-anchor="middle">SWAP 1 · ${escapeHtml(p1.label || "bridge pilot")}</text>
        <text class="rope-label rope-label--target" x="322" y="382" text-anchor="middle">SWAP 2 · ${escapeHtml(p2.label || "target pilot")}</text>
      </svg>
      <div class="chain-ropes-caption"><span class="dot dot--bridge"></span> bridge ${escapeHtml(b.route || "?")} <span class="dot dot--target"></span> target ${escapeHtml(t.route || "?")}</div>
    </div>`;
}

function planToCard(plan) {
  const phase = plan.phase || "planning";
  const interests = plan.interests || {};
  return {
    id: plan.chainId,
    chainId: plan.chainId,
    fingerprint: plan.fingerprint,
    planId: plan.id,
    planVersion: plan.version,
    planPhase: phase,
    dateMode: plan.mode,
    search: { dutyIds: plan.dutyIds || [], goal: plan.goal || {}, mode: plan.mode },
    original: plan.original,
    bridge: plan.bridge,
    target: plan.target,
    swaps: (plan.swaps || []).map((swap, i) => ({
      ...swap,
      interest: {
        status: interests[`swap${i + 1}`]?.status || "none",
        conditional: i === 1
      }
    })),
    blockers: plan.blockers || [],
    bridgeAcceptance: plan.bridgeAcceptance || "unknown",
    netEffect: plan.netEffect,
    progress: plan.progress || {},
    bridgeRosterDutyId: plan.bridgeRosterDutyId || null,
    bridgeHoldState: plan.bridgeHoldState || "unknown",
    state: phase === "swap2_completed" ? "contactable_lead" : "needs_your_action",
    canCopy: phase !== "blocked"
  };
}

function chainCard(result, index, pending) {
  const state = result.state || (pending ? "needs_your_action" : "contactable_lead");
  const title =
    result.planPhase === "swap1_completed"
      ? "Swap 1 complete — you hold the bridge"
      : result.planPhase === "swap2_completed"
        ? "Both swaps reported complete"
        : result.planPhase === "blocked"
          ? "Swap 2 blocked — swap 1 stands"
          : state === "contactable_lead"
            ? "Ready two-swap plan"
            : state === "needs_pilot_confirmation"
              ? "Waiting on a pilot"
              : state === "needs_bridge_acceptance"
                ? "Accept the bridge risk"
                : state === "needs_your_action"
                  ? "Two swaps, ready to ask"
                  : state === "needs_data_correction"
                    ? "Needs data correction"
                    : "Not actionable";
  const scoreLabel =
    result.planPhase === "swap1_completed"
      ? "Swap 1 reported"
      : result.planPhase === "swap2_completed"
        ? "Reported complete"
        : state === "contactable_lead"
          ? "Both interested"
          : state === "needs_pilot_confirmation"
            ? "Waiting"
            : state === "needs_bridge_acceptance"
              ? "Your call"
              : state === "needs_your_action"
                ? "Ask both pilots"
                : state === "needs_data_correction"
                  ? "Fix the data"
                  : "Closed";
  const modeLabel = result.dateMode === "same" ? "Same-date swaps" : "Nearby swaps (±1 day each)";
  const steps = (result.swaps || []).map(swapStepCard).join("");
  const copyButton =
    result.canCopy !== false
      ? `<button class="chain-copy" type="button" data-copy-chain="${escapeHtml(result.id || result.chainId || "")}">Copy plan</button>`
      : "";
  const cardId = result.id || result.chainId || "";
  const risk = `If swap 2 fails, you keep ${escapeHtml(result.bridge?.route || "the bridge duty")}. ${escapeHtml(
    result.netEffect || ""
  )}`.trim();
  return `
    <div class="chain-card-shell" data-chain-id="${escapeHtml(cardId)}">
      <button class="chain-plan-delete" type="button" data-dismiss-chain="${escapeHtml(cardId)}" aria-label="Remove this plan" title="Remove"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      <article class="chain-card${pending ? " chain-card--pending" : ""}">
      <div class="chain-top">
        <div class="chain-title">
          <span class="chain-index">PLAN ${String(index + 1).padStart(2, "0")}</span>
          <strong>${title}</strong>
          <span class="chain-sub">${modeLabel} · target ${escapeHtml(rangeText(result.target?.startDate, result.target?.endDate))}</span>
        </div>
        <div class="chain-actions">
          <span class="chain-score">${scoreLabel}</span>
          ${copyButton}
        </div>
      </div>
      <div class="chain-plan-headline">
        <div><span>Your target</span><strong>${escapeHtml(result.target?.route || "—")}</strong><small>${escapeHtml(rangeText(result.target?.startDate, result.target?.endDate))}</small></div>
        <div><span>Your bridge</span><strong>${escapeHtml(result.bridge?.route || "—")}</strong><small>${escapeHtml(rangeText(result.bridge?.startDate, result.bridge?.endDate))}</small></div>
      </div>
      ${doubleRopeVisual(result, index)}
      <div class="chain-steps">${steps}</div>
      <p class="chain-risk">${risk}</p>
      ${blockersBlock(result)}
      ${actionButtons(result)}
      <div class="chain-footer">
        <span class="chain-legend"><span><i class="solid"></i> Gold = swap 1 · teal = swap 2</span></span>
        <span>Discovery only. Two separate bilateral swaps; CrewSouk cannot approve either or undo swap 1.</span>
      </div>
      </article>
    </div>
  `;
}

function renderResults(data) {
  const list = document.getElementById("chainsList");
  const stats = document.getElementById("chainsStats");
  const alert = document.getElementById("chainsAlert");
  if (!list) return;
  lastResults = Array.isArray(data?.results) ? data.results : [];
  lastPending = Array.isArray(data?.pending) ? data.pending : [];
  lastDiagnostics = data?.diagnostics || null;
  if (data?.freeze) currentFreeze = data.freeze;
  applyModeUi();
  if (stats) {
    const s = data?.stats || {};
    const bits = [
      `${s.marketOffers ?? 0} offers`,
      `${lastResults.length} ready plan${lastResults.length === 1 ? "" : "s"}`
    ];
    if (s.needsBridge) bits.push(`${s.needsBridge} accept bridge`);
    if (s.needsYourAction) bits.push(`${s.needsYourAction} to ask`);
    if (s.needsConfirmation) bits.push(`${s.needsConfirmation} waiting`);
    if (s.needsData) bits.push(`${s.needsData} need data`);
    if (s.notActionable) bits.push(`${s.notActionable} closed`);
    bits.push(data?.dateMode === "same" ? "same-date swaps" : "±1 day per swap");
    stats.textContent = bits.join(" · ");
  }
  if (alert) {
    if (data?.freeze?.active) {
      alert.hidden = false;
      alert.innerHTML =
        "<strong>Roster freeze is active.</strong> Same start and end dates are forced; nearby variance is disabled.";
    } else {
      alert.hidden = true;
      alert.innerHTML = "";
    }
  }
  if (!lastResults.length && !lastPending.length) {
    renderEmpty(true);
    return;
  }
  const normal = lastResults.map((result, index) => chainCard(result, index, false)).join("");
  let offset = lastResults.length;
  const pendingBlocks = [
    ["needs_bridge_acceptance", "Accept the bridge risk"],
    ["needs_your_action", "Ask the pilots"],
    ["needs_pilot_confirmation", "Waiting on a pilot"],
    ["needs_data_correction", "Needs data correction"],
    ["not_actionable", "Not actionable"]
  ]
    .map(([state, label]) => {
      const items =
        state === "needs_bridge_acceptance"
          ? lastPending.filter(
              (result) =>
                (result.state || "needs_your_action") === state &&
                result.bridgeAcceptance !== "accepted"
            )
          : lastPending.filter((result) => (result.state || "needs_your_action") === state);
      if (!items.length) return "";
      const cards = items.map((result) => chainCard(result, offset++, true)).join("");
      return `<details class="chain-pending-block"${state === "needs_bridge_acceptance" || state === "needs_your_action" ? " open" : ""}><summary>${label} (${items.length})</summary>${cards}</details>`;
    })
    .join("");
  list.innerHTML = normal + pendingBlocks + renderDiagnostics(data?.diagnostics);
}

async function runSearch(ids, goal, recheck = false) {
  if (loading) return;
  const selected = Array.isArray(ids) ? ids : [];
  if (!selected.length) {
    updateAnchorHint();
    return;
  }
  const mode = currentMode();
  loading = true;
  searched = true;
  desiredIds = selected.map(Number);
  lastSelectedIds = selected;
  lastGoal = goal;
  lastMode = mode;
  lastSearch = { dutyIds: selected, goal, mode };
  lastCriteriaSignature = criteriaSignatureFor(selected, goal, mode);
  clearActivePlans();
  renderLoading();
  updateAnchorHint();
  try {
    const data = await api.post("/api/chains", { dutyIds: selected, goal, mode });
    renderResults(data);
  } catch (error) {
    lastDiagnostics = null;
    if (error?.status === 402) {
      renderLocked();
    } else {
      renderError(error?.message || "Try the search again.");
    }
  } finally {
    loading = false;
    updateAnchorHint();
  }
}

function readGoal() {
  return goalFromForm();
}

function criteriaSignatureFor(ids, goal, mode) {
  return JSON.stringify({
    ids: (Array.isArray(ids) ? ids : []).map(Number).sort((a, b) => a - b),
    goal,
    mode
  });
}

function currentCriteriaSignature() {
  return criteriaSignatureFor(checkedDutyIds(), readGoal(), currentMode());
}

// Re-run only when the give/want criteria actually change; polling and view
// switches must never reload an existing result set.
function scheduleAutoSearch() {
  if (!interacted) return;
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const ids = checkedDutyIds();
    if (!ids.length) {
      updateAnchorHint();
      return;
    }
    if (currentCriteriaSignature() === lastCriteriaSignature) return;
    void runSearch(ids, readGoal());
  }, 450);
}

async function requestConfirmation(resultId, role) {
  const result = [...lastResults, ...lastPending].find((item) => item.id === resultId);
  if (!result || !lastSearch) return;
  try {
    await api.post("/api/chains/request-confirmation", {
      chainId: result.chainId,
      fingerprint: result.fingerprint,
      role,
      dutyIds: lastSearch.dutyIds,
      goal: lastSearch.goal,
      mode: lastSearch.mode
    });
    toast(`${role} confirmation requested.`);
    await runSearch(lastSearch.dutyIds, lastSearch.goal, true);
  } catch (error) {
    toast(
      error?.message === "chain_changed"
        ? "That chain changed. Search again before requesting confirmation."
        : error?.message === "pilot_not_registered"
          ? "This pilot isn't on the platform yet. Invite him?"
          : error?.message === "in_app_unavailable"
            ? "This pilot can't receive CrewSouk alerts yet."
            : error?.message === "already_answered"
              ? "That pilot already answered this replacement."
              : error?.message === "not_actionable"
                ? "This chain is no longer actionable."
                : "Could not request confirmation."
    );
  }
}

function clientCopyText(result) {
  const original = result.original || {};
  const bridge = result.bridge || {};
  const target = result.target || {};
  const range = (duty) => rangeText(duty?.startDate, duty?.endDate);
  const step = (swap) => {
    if (!swap) return "";
    const cp = swap.counterpart || {};
    const give = swap.youGive || {};
    const get = swap.youReceive || {};
    const heading =
      swap.step === 1
        ? "Step 1 (swap 1 — bridge)"
        : "Step 2 (swap 2 — target, after swap 1 succeeds)";
    const interest = swap.interest?.status || "not asked";
    const conditional = swap.interest?.conditional ? " (conditional)" : "";
    return [
      heading,
      `  You give out your ${give.route || "duty"} (${range(give)}) in exchange for ${cp.label || "the other pilot"}'s ${get.route || "duty"} (${range(get)}).`,
      `  Roster: ${swap.roster?.label || "not checked"}`,
      `  Interest: ${interest}${conditional}`
    ].join("\n");
  };
  return [
    "CrewSouk — two-swap plan",
    `Your target: ${target.route || "target"} (${range(target)}).`,
    `Your bridge: ${bridge.route || "bridge"} (${range(bridge)}).`,
    `Your original duty: ${original.route || "your duty"} (${range(original)}).`,
    "",
    step(result.swaps?.[0]),
    "",
    step(result.swaps?.[1]),
    "",
    `If swap 2 fails, you keep ${bridge.route || "the bridge"}. ${result.netEffect || ""}`.trim(),
    ...(result.blockers?.length
      ? ["", "Open items:", ...result.blockers.map((blocker) => `- ${blocker.message}`)]
      : []),
    "",
    "Discovery only. Each swap is a separate bilateral exchange on the company platform."
  ].join("\n");
}

async function copyToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the textarea fallback
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

async function copyChainFresh(resultId) {
  const result = cardFor(resultId);
  if (!result) return;
  let text = null;
  try {
    if (result.planId) {
      const data = await api.post(`/api/chains/plans/${result.planId}/copy`, {});
      text = data?.copyText || null;
    } else {
      const search = result.search || lastSearch;
      if (search) {
        const data = await api.post("/api/chains/copy", {
          chainId: result.chainId,
          fingerprint: result.fingerprint,
          dutyIds: search.dutyIds,
          goal: search.goal,
          mode: search.mode
        });
        text = data?.chain?.copyText || null;
      }
    }
  } catch {
    text = null;
  }
  if (!text) text = clientCopyText(result);
  const copied = await copyToClipboard(text);
  toast(copied ? "Plan copied — paste it into your notes." : "Could not copy. Select the plan text manually.");
}
async function ensurePlan(result) {
  if (result.planId) return { planId: result.planId, version: result.planVersion };
  if (!lastSearch) throw new Error("no_search");
  const data = await api.post("/api/chains/plans", {
    chainId: result.chainId,
    fingerprint: result.fingerprint,
    mode: result.dateMode || lastSearch.mode,
    dutyIds: lastSearch.dutyIds,
    goal: lastSearch.goal
  });
  return { planId: data?.plan?.id, version: data?.plan?.version };
}

function cardFor(resultId) {
  return [...lastResults, ...lastPending, ...lastPlans.map(planToCard)].find(
    (item) => item.id === resultId || item.chainId === resultId
  );
}

async function askStep(resultId, step) {
  const result = cardFor(resultId);
  const search = result?.search || lastSearch;
  if (!result || !search) return;
  try {
    const { planId } = await ensurePlan(result);
    if (!planId) throw new Error("plan_failed");
    await api.post("/api/chains/request-confirmation", {
      chainId: result.chainId,
      fingerprint: result.fingerprint,
      role: step === 1 ? "C" : "B",
      dutyIds: search.dutyIds,
      goal: search.goal,
      mode: result.dateMode || search.mode
    });
    toast(
      step === 2
        ? `Asked ${result.swaps?.[1]?.counterpart?.label || "the target pilot"} — conditional on you getting the bridge first.`
        : `Asked ${result.swaps?.[0]?.counterpart?.label || "the bridge pilot"} about swap 1.`
    );
    if (lastSearch) await runSearch(lastSearch.dutyIds, lastSearch.goal, true);
    await loadActivePlans();
  } catch (error) {
    toast(
      error?.message === "pilot_not_registered"
        ? "This pilot isn't on the platform yet. Invite him?"
        : error?.message === "in_app_unavailable"
          ? "This pilot can't receive CrewSouk alerts yet."
          : error?.message === "chain_changed"
            ? "This plan changed. Run the search again."
            : error?.message === "not_actionable"
              ? "This plan can't be requested right now."
              : error?.message === "already_answered"
                ? "This pilot has already answered."
                : "Could not send the request."
    );
  }
}

async function recordProgress(resultId, step, status) {
  const result = cardFor(resultId);
  if (!result) return;
  try {
    const { planId } = await ensurePlan(result);
    if (!planId) throw new Error("plan_failed");
    await api.post(`/api/chains/plans/${planId}/progress`, {
      step,
      status,
      source: "pilot_reported"
    });
    toast(
      status === "completed"
        ? `Swap ${step} recorded as completed (pilot-reported).`
        : status === "submitted"
          ? `Swap ${step} recorded as submitted.`
          : "Swap 2 marked unavailable; swap 1 stands."
    );
    if (lastSearch) await runSearch(lastSearch.dutyIds, lastSearch.goal, true);
    await loadActivePlans();
  } catch {
    toast("Could not record progress.");
  }
}

function prefillGoalForm(goal) {
  const open = document.getElementById("chainGoalOpen");
  if (open) open.checked = Boolean(goal?.open);
  const route = document.getElementById("chainGoalRoute");
  if (route) route.value = (goal?.routes?.[0] || "").slice(0, 3);
  const from = document.getElementById("chainGoalFrom");
  const to = document.getElementById("chainGoalTo");
  const range = goal?.dates?.[0];
  if (from) from.value = range?.start || "";
  if (to) to.value = range?.end || "";
  for (const [id, type] of [
    ["chainGoalEurope", "EUROPE"],
    ["chainGoalFreighter", "FREIGHTER"],
    ["chainGoalUnitedStates", "UNITED_STATES"],
    ["chainGoalEast", "EAST"]
  ]) {
    const chip = document.getElementById(id);
    if (chip) chip.checked = Boolean(goal?.types?.includes(type));
  }
  if (open) open.dispatchEvent(new Event("change", { bubbles: true }));
}

async function dismissCard(resultId) {
  const result = cardFor(resultId);
  if (!result) return;
  if (result.planId) {
    try {
      await api.del(`/api/chains/plans/${result.planId}`);
      lastPlans = lastPlans.filter((plan) => Number(plan.id) !== Number(result.planId));
    } catch {
      // still remove it locally
    }
  }
  lastResults = lastResults.filter((item) => item.id !== resultId);
  lastPending = lastPending.filter((item) => item.id !== resultId);
  for (const node of document.querySelectorAll(".chain-card-shell")) {
    if (node.dataset.chainId === resultId) {
      node.remove();
      break;
    }
  }
  if (result.planId) await loadActivePlans();
  if (!lastResults.length && !lastPending.length && !lastPlans.length) renderEmpty(true);
  toast(result.planId ? "Plan removed." : "Removed from this result set.");
}
async function findAnotherSwap(resultId) {
  const result = cardFor(resultId);
  if (!result) return;
  let dutyId = result.bridgeRosterDutyId || null;
  if (!dutyId && result.planId) {
    try {
      const data = await api.get(`/api/chains/plans/${result.planId}`);
      dutyId = data?.plan?.bridgeRosterDutyId || null;
    } catch {
      dutyId = null;
    }
  }
  if (!dutyId) {
    toast("Your bridge isn't on your uploaded roster yet. Update the roster, then try again.");
    return;
  }
  const search = result.search || lastSearch;
  const goal = search?.goal || {};
  try {
    desiredIds = [Number(dutyId)];
    await api.post(`/api/my-roster/duties/${dutyId}/select`, { selected: true });
    await loadMyDuties({ force: true });
    prefillGoalForm(goal);
    desiredIds = [Number(dutyId)];
    renderMyDuties();
    await runSearch([Number(dutyId)], goal);
    toast("Anchored on your bridge duty. Looking for a new path to your original target.");
    document.getElementById("chainsList")?.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch {
    toast("Could not start a new search from your bridge duty.");
  }
}

let loadedConfirmationId = null;

function confirmationDateText(duty) {
  if (!duty) return "";
  return `${duty.route || "Duty"} · ${rangeText(duty.startDate, duty.endDate)}`;
}

function renderConfirmationPanel(confirmation) {
  const panel = document.getElementById("chainConfirmPanel");
  if (!panel) return;
  if (!confirmation) {
    panel.hidden = true;
    panel.innerHTML = "";
    return;
  }
  panel.hidden = false;
  const status = confirmation.status || "requested";
  const canDecide = status === "requested" && !confirmation.stale;
  const statusText =
    status === "confirmed"
      ? "Confirmed"
      : status === "declined"
        ? "Declined"
        : status === "expired"
          ? "Expired"
          : "Awaiting your confirmation";
  panel.innerHTML = `
    <div class="chain-confirm-card${status === "confirmed" ? " is-confirmed" : ""}">
      <div class="chain-confirm-head">
        <div>
          <p class="chains-eyebrow">Private duty confirmation</p>
          <h3>${confirmation.conditional ? "Conditional interest in swap 2" : "Confirm swap 1 (bridge)"}</h3>
        </div>
        <span class="chain-confirm-status-pill">${escapeHtml(statusText)}</span>
      </div>
      <p class="chain-confirm-note">${escapeHtml(confirmation.note || "Only this specific pair is shared. Your full roster is not visible to the other pilots.")}</p>
      <div class="chain-confirm-pair">
        <div>
          <span>You give</span>
          <strong>${escapeHtml(confirmationDateText(confirmation.give))}</strong>
          <small>${escapeHtml(confirmation.give?.dutyCode || "")}</small>
        </div>
        <div>
          <span>You receive</span>
          <strong>${escapeHtml(confirmationDateText(confirmation.receive))}</strong>
          <small>${escapeHtml(confirmation.receive?.dutyCode || "")}</small>
        </div>
      </div>
      <p class="chain-confirm-counterpart">
        Requested by ${escapeHtml(confirmation.requester?.staffNumber ? `staff ${confirmation.requester.staffNumber}` : "a crew member")}
        · counterpart ${escapeHtml(confirmation.counterpart?.staffNumber ? `staff ${confirmation.counterpart.staffNumber}` : "staff number not linked")}
      </p>
      ${confirmation.stale ? '<p class="chain-confirm-warning">A duty or offer changed after this request. This confirmation is no longer valid.</p>' : ""}
      ${
        canDecide
          ? `<div class="chain-confirm-actions">
               <button class="button primary small" type="button" data-confirm-action="confirm">Confirm this replacement</button>
               <button class="button ghost small" type="button" data-confirm-action="decline">Decline</button>
             </div>`
          : ""
      }
      <p class="chain-confirm-foot">Discovery only. Check the exchange and company rules on the company platform.</p>
    </div>
  `;
  panel.querySelectorAll("[data-confirm-action]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (!loadedConfirmationId) return;
      const action = button.dataset.confirmAction;
      button.disabled = true;
      try {
        await api.post(`/api/chains/confirmations/${loadedConfirmationId}/${action}`);
        toast(action === "confirm" ? "Replacement confirmed." : "Replacement declined.");
        loadedConfirmationId = null;
        void loadConfirmationFromUrl();
      } catch (error) {
        toast(
          error?.message === "confirmation_stale"
            ? "This replacement changed; ask the requester to search again."
            : "Could not update the confirmation."
        );
        button.disabled = false;
      }
    });
  });
}

async function loadConfirmationFromUrl() {
  const id = Number(new URLSearchParams(location.search).get("chainConfirm"));
  if (!id) {
    loadedConfirmationId = null;
    renderConfirmationPanel(null);
    return;
  }
  loadedConfirmationId = id;
  try {
    const data = await api.get(`/api/chains/confirmations/${id}`);
    renderConfirmationPanel(data?.confirmation || null);
  } catch {
    renderConfirmationPanel({
      status: "expired",
      give: null,
      receive: null,
      requester: null,
      counterpart: null,
      stale: true,
      note: "This confirmation could not be loaded."
    });
  }
}

function clearActivePlans() {
  planLoadToken += 1;
  lastPlans = [];
  const box = document.getElementById("chainPlans");
  if (box) {
    box.hidden = true;
    box.innerHTML = "";
  }
}

async function loadActivePlans() {
  const box = document.getElementById("chainPlans");
  const token = planLoadToken;
  try {
    const data = await api.get("/api/chains/plans");
    if (token !== planLoadToken) return;
    lastPlans = Array.isArray(data?.plans) ? data.plans : [];
    if (!box) return;
    if (!lastPlans.length) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    box.hidden = false;
    box.innerHTML =
      `<p class="chain-plans-title">Active plans</p>` +
      lastPlans
        .map((plan, index) => chainCard(planToCard(plan), index, false))
        .join("");
  } catch {
    if (box) box.hidden = true;
  }
}

export function refreshChains() {
  void loadConfirmationFromUrl();
  void loadMyDuties();
  // Active plans are a resume aid, not part of a fresh search result. Once a
  // search has run, leave them cleared until the pilot acts on a plan.
  if (!searched) void loadActivePlans();
}

export function resetChains() {
  lastResults = [];
  lastPending = [];
  lastPlans = [];
  lastDiagnostics = null;
  lastSearch = null;
  lastGoal = null;
  lastMode = "nearby";
  lastSelectedIds = [];
  desiredIds = null;
  lastCriteriaSignature = null;
  // Keep the plan list from auto-reloading until the pilot runs a fresh search.
  searched = true;
  loading = false;
  clearActivePlans();
  const list = document.getElementById("chainsList");
  if (list) list.innerHTML = "";
  const stats = document.getElementById("chainsStats");
  if (stats) stats.textContent = "Pick a duty and what you want";
  const alert = document.getElementById("chainsAlert");
  if (alert) {
    alert.hidden = true;
    alert.textContent = "";
  }
  const panel = document.getElementById("chainConfirmPanel");
  if (panel) {
    panel.hidden = true;
    panel.innerHTML = "";
  }
  loadedConfirmationId = null;
  renderEmpty(false);
  updateAnchorHint();
}

export function initChains() {
  // Entering the chains tab refreshes the duty picker so roster edits show up,
  // while polling and in-tab criterion changes never refetch it.
  document.querySelector('[data-view="chains"]')?.addEventListener("click", () => {
    void loadMyDuties({ force: true });
  });
  const form = document.getElementById("chainAnchorForm");
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    interacted = true;
    const ids = checkedDutyIds();
    if (!ids.length) {
      updateAnchorHint();
      return;
    }
    void runSearch(ids, readGoal());
  });
  // A change to the give or want criteria re-runs the search; nothing else does.
  form?.addEventListener("change", () => {
    interacted = true;
    scheduleAutoSearch();
  });
  document.getElementById("chainDutyOptions")?.addEventListener("change", updateAnchorHint);
  document.getElementById("chainGoalOpen")?.addEventListener("change", () => {
    const open = Boolean(document.getElementById("chainGoalOpen")?.checked);
    for (const id of [
      "chainGoalRoute",
      "chainGoalEurope",
      "chainGoalFreighter",
      "chainGoalUnitedStates",
      "chainGoalEast"
    ]) {
      const control = document.getElementById(id);
      if (control) control.disabled = open;
    }
  });
  // Presets are mutually exclusive: only one type can be active at a time.
  const typeIds = ["chainGoalEurope", "chainGoalFreighter", "chainGoalUnitedStates", "chainGoalEast"];
  for (const typeId of typeIds) {
    document.getElementById(typeId)?.addEventListener("change", (event) => {
      if (!event.target.checked) return;
      for (const otherId of typeIds) {
        if (otherId === typeId) continue;
        const other = document.getElementById(otherId);
        if (other) other.checked = false;
      }
    });
  }
  document.getElementById("chainGoalRoute")?.addEventListener("input", (event) => {
    event.target.value = event.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
  });
  document.getElementById("chainGoalMode")?.addEventListener("change", applyModeUi);
  document.getElementById("chainWatch")?.addEventListener("change", applyWatchSelection);
  const handleChainsClick = (event) => {
    const cardId = event.target.closest("[data-chain-id]")?.dataset.chainId;
    const ask = event.target.closest("[data-ask-step]");
    if (ask) {
      void askStep(cardId, Number(ask.dataset.askStep));
      return;
    }
    const progress = event.target.closest("[data-progress-step]");
    if (progress) {
      void recordProgress(
        cardId,
        Number(progress.dataset.progressStep),
        progress.dataset.progressStatus
      );
      return;
    }
    const dismissButton = event.target.closest("[data-dismiss-chain]");
    if (dismissButton) {
      void dismissCard(cardId);
      return;
    }
    const anchorBridge = event.target.closest("[data-anchor-bridge]");
    if (anchorBridge) {
      void findAnotherSwap(cardId);
      return;
    }
    const request = event.target.closest("[data-request-confirm]");
    if (request) {
      void requestConfirmation(request.dataset.chainId, request.dataset.requestConfirm);
      return;
    }
    const copyChain = event.target.closest("[data-copy-chain]");
    if (copyChain) {
      void copyChainFresh(copyChain.dataset.copyChain);
      return;
    }
    const copyStaff = event.target.closest("[data-copy-staff]");
    if (copyStaff) {
      navigator.clipboard.writeText(copyStaff.dataset.copyStaff || "").then(
        () => toast("Staff number copied."),
        () => toast("Could not copy. Select it manually.")
      );
    }
  };
  document.getElementById("chainsList")?.addEventListener("click", handleChainsClick);
  document.getElementById("chainPlans")?.addEventListener("click", handleChainsClick);
  renderEmpty(false);
  applyModeUi();
  void loadConfirmationFromUrl();
}
