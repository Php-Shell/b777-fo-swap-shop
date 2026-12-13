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
      <h3>Finding ${mode === "same" ? "same-date" : "nearby-date"} constellations…</h3>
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
        <p>Rejections: <strong>${rejections.dateMode ?? 0}</strong> date spread, <strong>${rejections.roster ?? 0}</strong> your roster, <strong>${rejections.noMatch ?? 0}</strong> request, <strong>${rejections.openLoop ?? 0}</strong> open loop</p>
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
      <p class="chains-eyebrow">${searchedNow ? "No constellation found" : "Your search"}</p>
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
          : "Pick the duty you are willing to give and what you want in return. We will subtract only that duty and check the incoming duty against your remaining roster."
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
      <p>Activate your CrewSouk membership to explore three-way possibilities.</p>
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
      <h3>The constellation is out of range</h3>
      <p>${escapeHtml(message || "Try the search again.")}</p>
      <button class="button primary small" type="button" id="chainsRetry">Try again</button>
    </div>
  `;
  document.getElementById("chainsRetry")?.addEventListener("click", () => {
    void runSearch(lastSelectedIds, lastGoal, true);
  });
}

function statusLabel(status) {
  if (status === "fit") return "Perfect link";
  if (status === "possible") return "Possible link";
  if (status === "open") return "Open to anything";
  if (status === "ambiguous") return "Needs review";
  return "Check";
}

function assessmentLine(recipient, result) {
  const a = result.assessments[recipient];
  if (!a) return "";
  const labels = {
    A: "You",
    B: "B",
    C: "C"
  };
  const net = recipient === "A" && a.netChange
    ? `<small class="chain-net">Remove ${escapeHtml(a.netChange.removed.route || "your duty")} ${escapeHtml(
        rangeText(a.netChange.removed.startDate, a.netChange.removed.endDate)
      )}; add ${escapeHtml(a.netChange.added.route || "the incoming duty")} ${escapeHtml(
        rangeText(a.netChange.added.startDate, a.netChange.added.endDate)
      )}.</small>`
    : "";
  return `
    <div class="chain-assessment chain-assessment-${recipient.toLowerCase()}">
      <div class="chain-assessment-top">
        <strong>${labels[recipient]}</strong>
        <span class="chain-assessment-pill">${escapeHtml(statusLabel(a.preferenceFit))}</span>
      </div>
      <p>${escapeHtml(a.rosterLabel || "")}</p>
      ${net}
      ${a.rosterReasons?.length ? `<small>${escapeHtml(a.rosterReasons.join(" "))}</small>` : ""}
      ${a.dateEvidenceLabel ? `<small>${escapeHtml(a.dateEvidenceLabel)}</small>` : ""}
      ${a.caveats?.length ? `<small>${escapeHtml(a.caveats.join(" "))}</small>` : ""}
    </div>
  `;
}

function nodeCard(node, index) {
  const mine = Boolean(node.mine);
  const staff = node.staffId || "Staff ID not linked";
  const route = node.route || "Route TBC";
  const dates = rangeText(node.startDate, node.endDate);
  const wants = node.wantsLabel || "Open to anything";
  const copyButton =
    !mine && node.staffVisible && node.staffId
      ? `<button class="chain-copy-staff" type="button" data-copy-staff="${escapeHtml(node.staffId)}" title="Copy staff number">Copy staff</button>`
      : "";
  const badges = [
    mine ? '<span class="chain-you">You</span>' : "",
    node.freighter ? '<span class="chain-freighter">Freighter (DWC)</span>' : ""
  ]
    .filter(Boolean)
    .join("");
  return `
    <div class="chain-node chain-node-${index}${mine ? " chain-node--mine" : ""}" data-node-key="${escapeHtml(node.key)}">
      <div class="chain-node-glow" aria-hidden="true"></div>
      <div class="chain-node-top">
        <span class="chain-avatar">${nodeAvatar(node)}</span>
        <div class="chain-node-identity">
          <span class="chain-node-kicker">${mine ? "Your duty" : "Market offer"}</span>
          <strong class="chain-node-staff">${mine ? "You" : `Staff ${escapeHtml(staff)}`}</strong>
        </div>
        <div class="chain-node-badges">${badges}</div>
      </div>
      <div class="chain-node-route">${escapeHtml(route)}</div>
      <div class="chain-node-dates">${escapeHtml(dates)}</div>
      <div class="chain-node-wants"><span>${mine ? "You want" : "Wants"}</span>${escapeHtml(wants)}</div>
      <div class="chain-node-foot">
        <span class="chain-node-duty">${node.dutyCode ? `Duty ${escapeHtml(node.dutyCode)}` : ""}</span>
        ${copyButton}
      </div>
    </div>
  `;
}

function legCard(link, result, nodeMap) {
  const giver = nodeMap.get(link.from);
  const wanter = nodeMap.get(link.to);
  const assessment = result.assessments[link.recipient];
  const recipientLabel = link.recipient === "A" ? "You receive" : `${link.recipient} receives`;
  return `
    <div class="chain-leg">
      <div class="chain-leg-top">
        <span class="chain-leg-status">${escapeHtml(statusLabel(link.status))}</span>
        <span class="chain-leg-route">${escapeHtml(recipientLabel)} ${escapeHtml(giver?.route || "duty")}</span>
      </div>
      <p class="chain-leg-reason">${escapeHtml(link.reason || "")}</p>
      <small>${escapeHtml(assessment?.rosterLabel || assessment?.dateEvidenceLabel || "")}</small>
    </div>
  `;
}

function confirmationBlock(result) {
  if (!result.canRequest) return "";
  const statuses = result.confirmationStatuses || {};
  const pairs = result.confirmationPairs || {};
  const reachable = result.confirmationReachable || {};
  const rows = ["B", "C"].map((role) => {
    const pair = pairs[role];
    const status = statuses[role] || "not_requested";
    if (status === "confirmed") {
      return `<div class="chain-confirm-line is-confirmed"><strong>${role}</strong><span>Replacement confirmed.</span></div>`;
    }
    if (status === "declined") {
      return `<div class="chain-confirm-line is-declined"><strong>${role}</strong><span>Replacement declined.</span></div>`;
    }
    if (status === "expired") {
      return `<div class="chain-confirm-line is-expired"><strong>${role}</strong><span>Confirmation expired; search again.</span></div>`;
    }
    if (status === "requested") {
      return `<div class="chain-confirm-line is-requested"><strong>${role}</strong><span>Confirmation requested.</span></div>`;
    }
    if (!pair || !pair.userId) {
      const node = result.nodes?.[role === "B" ? 1 : 2];
      if (node?.staffVisible && node?.staffId) {
        return `<div class="chain-confirm-line"><strong>${role}</strong><span>Not on CrewSouk — contact staff ${escapeHtml(node.staffId)} directly.</span></div>`;
      }
      return `<div class="chain-confirm-line"><strong>${role}</strong><span>Not on CrewSouk — the staff number is not visible to you.</span></div>`;
    }
    if (reachable[role] === false) {
      return `<div class="chain-confirm-line"><strong>${role}</strong><span>In-app confirmation unavailable — contact via the staff number.</span></div>`;
    }
    return `<div class="chain-confirm-line"><strong>${role}</strong><button class="chain-confirm-request" type="button" data-request-confirm="${role}" data-chain-id="${escapeHtml(result.id)}">Request ${role} confirmation</button></div>`;
  });
  return `<div class="chain-confirmations">${rows.join("")}</div>`;
}

function pilotChipName(node) {
  if (!node) return "Pilot";
  if (node.mine) return "You";
  const staff = node.staffId ? String(node.staffId) : "";
  if (staff && !staff.includes("•")) return `Staff ${staff}`;
  return "Another pilot";
}

function swapTimeline(result, nodeMap) {
  const steps = result.links
    .map((link, index) => {
      const giver = nodeMap.get(link.from);
      const receiver = nodeMap.get(link.to);
      const mine = Boolean(giver?.mine || receiver?.mine);
      const duty = [
        giver?.route || "Duty",
        rangeText(giver?.startDate, giver?.endDate),
        giver?.dutyCode ? `Duty ${giver.dutyCode}` : ""
      ].filter(Boolean);
      return `
        <li class="chain-swap${mine ? " chain-swap--mine" : ""}">
          <span class="chain-swap-step">${index + 1}</span>
          <div class="chain-swap-body">
            <div class="chain-swap-pair">
              <span class="chain-swap-person${giver?.mine ? " is-mine" : ""}">${escapeHtml(pilotChipName(giver))}</span>
              <span class="chain-swap-give" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15"/><path d="m13 6 6 6-6 6"/></svg></span>
              <span class="chain-swap-person${receiver?.mine ? " is-mine" : ""}">${escapeHtml(pilotChipName(receiver))}</span>
            </div>
            <div class="chain-swap-duty">
              <strong>${escapeHtml(duty[0] || "Duty")}</strong>
              <span>${escapeHtml(duty.slice(1).join(" · "))}</span>
            </div>
          </div>
        </li>`;
    })
    .join("");
  return `<div class="chain-swaps-wrap"><p class="chain-swaps-title">Swap order</p><ol class="chain-swaps">${steps}</ol></div>`;
}

function chainCard(result, index, pending) {
  const nodeMap = new Map(result.nodes.map((node) => [node.key, node]));
  const keyToIndex = new Map(result.nodes.map((node, nodeIndex) => [node.key, nodeIndex]));
  const arcs = result.links
    .map((link, linkIndex) => {
      const from = keyToIndex.get(link.from);
      const to = keyToIndex.get(link.to);
      const path = ARC_PATHS[`${from}:${to}`];
      if (!path) return "";
      const step = linkIndex + 1;
      const id = `chain-arc-${index}-${linkIndex}`;
      const duration = `${3.6 + step * 0.5}s`;
      const begin = `${(step - 1) * 0.5}s`;
      return `
        <path id="${id}" class="chain-arc" d="${path}" style="stroke:url(#chain-grad-${index})" marker-end="url(#chain-arrow-${index})" />
        <circle class="chain-arc-particle" r="3.2">
          <animateMotion dur="${duration}" begin="${begin}" repeatCount="indefinite">
            <mpath href="#${id}" />
          </animateMotion>
          <animate attributeName="opacity" values="0;1;1;0" dur="${duration}" begin="${begin}" repeatCount="indefinite" />
        </circle>
      `;
    })
    .join("");
  const stepBadges = result.links
    .map((link, linkIndex) => {
      const from = keyToIndex.get(link.from);
      const to = keyToIndex.get(link.to);
      const pos = ARC_STEP_POS[`${from}:${to}`];
      if (!pos) return "";
      return `<span class="chain-step-badge" style="left:${((pos.x / 640) * 100).toFixed(2)}%;top:${((pos.y / 460) * 100).toFixed(2)}%">${linkIndex + 1}</span>`;
    })
    .join("");
  const legs = result.links.map((link) => legCard(link, result, nodeMap)).join("");
  const state = result.state || (pending ? "needs_pilot_confirmation" : "contactable_lead");
  const openQuestions = [
    ...(result.stateReasons || []),
    ...(result.pendingReasons || []).filter(
      (reason) => !(result.stateReasons || []).includes(reason)
    )
  ];
  const openQuestionsBlock = openQuestions.length
    ? `<div class="chain-pending-reasons">${openQuestions
        .map((reason) => `<p>${escapeHtml(reason)}</p>`)
        .join("")}</div>`
    : "";
  const modeLabel = result.dateMode === "same" ? "Same roster dates" : "Nearby dates (±1 day)";
  const title =
    state === "contactable_lead"
      ? "Three-way constellation"
      : state === "needs_pilot_confirmation"
        ? "Needs a pilot’s confirmation"
        : state === "needs_data_correction"
          ? "Needs a data correction"
          : "Not actionable";
  const scoreLabel =
    state === "contactable_lead"
      ? result.dateMode === "same"
        ? "Same-date lead"
        : "Nearby lead"
      : state === "needs_pilot_confirmation"
        ? "Needs confirmation"
        : state === "needs_data_correction"
          ? "Fix the data"
          : "Closed";
  const nextStep =
    state === "contactable_lead"
      ? "Next step: contact the pilots and check the exchange on the company platform. No execution order is implied."
      : state === "needs_pilot_confirmation"
        ? "Next step: request only the recipients who can confirm in-app, or contact them via the staff number. Discovery only."
        : state === "needs_data_correction"
          ? "Next step: fix the flagged owner, date or roster coverage above, then search again."
          : "A participant declined or the evidence no longer holds; this chain is closed.";
  return `
    <article class="chain-card${pending ? " chain-card--pending" : ""}" data-chain-id="${escapeHtml(result.id)}">
      <div class="chain-top">
        <div class="chain-title">
          <span class="chain-index">CHAIN ${String(index + 1).padStart(2, "0")}</span>
          <strong>${title}</strong>
          <span class="chain-sub">${modeLabel} · ${escapeHtml(rangeText(result.window.start, result.window.end))}</span>
        </div>
        <div class="chain-actions">
          <span class="chain-score">${scoreLabel}</span>
          ${
            result.canCopy !== false
              ? `<button class="chain-copy" type="button" data-copy-chain="${escapeHtml(result.id)}">Copy chain</button>`
              : ""
          }
        </div>
      </div>
      <div class="chain-summary">
        <p class="chain-summary-headline">${escapeHtml(result.summary.headline)}</p>
        <div class="chain-assessments">
          ${assessmentLine("A", result)}
          ${assessmentLine("B", result)}
          ${assessmentLine("C", result)}
        </div>
        ${confirmationBlock(result)}
        ${openQuestionsBlock}
        <p class="chain-next">${nextStep}</p>
      </div>
      <div class="chain-visual">
        <svg class="chain-orbit" viewBox="0 0 640 460" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="chain-grad-${index}" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#f3d488" />
              <stop offset="0.55" stop-color="#2f93a4" />
              <stop offset="1" stop-color="#8fdce6" />
            </linearGradient>
            <marker id="chain-arrow-${index}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#f3d488" />
            </marker>
          </defs>
          <path class="chain-orbit-line" d="M 348 148 C 512 168 566 300 488 350 C 390 420 240 420 152 350 C 74 300 148 168 300 148 Z" />
          ${arcs}
        </svg>
        <div class="chain-hub" aria-hidden="true"><span>3</span><small>WAY</small></div>
        ${stepBadges}
        ${result.nodes.map((node, nodeIndex) => nodeCard(node, nodeIndex)).join("")}
      </div>
      ${swapTimeline(result, nodeMap)}
      <div class="chain-legs">${legs}</div>
      <div class="chain-footer">
        <span class="chain-legend">
          <span><i class="solid"></i> Your duty / market offer</span>
        </span>
        <span>Discovery only — verify dates, duties and approvals on the company platform.</span>
      </div>
    </article>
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
      `${lastResults.length} lead${lastResults.length === 1 ? "" : "s"}`
    ];
    if (s.needsConfirmation) bits.push(`${s.needsConfirmation} need confirmation`);
    if (s.needsData) bits.push(`${s.needsData} need data`);
    if (s.notActionable) bits.push(`${s.notActionable} closed`);
    bits.push(data?.dateMode === "same" ? "same dates" : "±1 day");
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
    ["needs_pilot_confirmation", "Needs pilot confirmation"],
    ["needs_data_correction", "Needs data correction"],
    ["not_actionable", "Not actionable"]
  ]
    .map(([state, label]) => {
      const items = lastPending.filter(
        (result) => (result.state || "needs_pilot_confirmation") === state
      );
      if (!items.length) return "";
      const cards = items
        .map((result) => chainCard(result, offset++, true))
        .join("");
      return `<details class="chain-pending-block"${state === "needs_pilot_confirmation" ? " open" : ""}><summary>${label} (${items.length})</summary>${cards}</details>`;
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
          ? "That pilot is not on CrewSouk. Contact them via the staff number."
          : error?.message === "in_app_unavailable"
            ? "In-app confirmation is unavailable for that pilot. Contact them via the staff number."
            : error?.message === "already_answered"
              ? "That pilot already answered this replacement."
              : error?.message === "not_actionable"
                ? "This chain is no longer actionable."
                : "Could not request confirmation."
    );
  }
}

async function copyChainFresh(resultId) {
  const result = [...lastResults, ...lastPending].find((item) => item.id === resultId);
  if (!result || !lastSearch) return;
  try {
    const data = await api.post("/api/chains/copy", {
      chainId: result.chainId,
      fingerprint: result.fingerprint,
      dutyIds: lastSearch.dutyIds,
      goal: lastSearch.goal,
      mode: lastSearch.mode
    });
    const text = data?.chain?.copyText;
    if (!text) throw new Error("empty_copy");
    await navigator.clipboard.writeText(text).then(
      () => toast("Chain re-checked and copied."),
      () => toast("Could not copy. Select it manually.")
    );
  } catch (error) {
    toast(
      error?.message === "chain_changed"
        ? "This chain changed since it was shown. Search again."
        : error?.message === "not_actionable"
          ? "This chain is no longer actionable."
          : error?.status === 402
            ? "Activate your membership to copy chains."
            : "Could not re-check this chain. Search again before copying."
    );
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
          <h3>Confirm a three-way replacement</h3>
        </div>
        <span class="chain-confirm-status-pill">${escapeHtml(statusText)}</span>
      </div>
      <p class="chain-confirm-note">Only this specific pair is shared. Your full roster is not visible to the other pilots.</p>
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

export function refreshChains() {
  void loadConfirmationFromUrl();
  void loadMyDuties();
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
  document.getElementById("chainGoalRoute")?.addEventListener("input", (event) => {
    event.target.value = event.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
  });
  document.getElementById("chainGoalMode")?.addEventListener("change", applyModeUi);
  document.getElementById("chainWatch")?.addEventListener("change", applyWatchSelection);
  document.getElementById("chainsList")?.addEventListener("click", (event) => {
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
  });
  renderEmpty(false);
  applyModeUi();
  void loadConfirmationFromUrl();
}
