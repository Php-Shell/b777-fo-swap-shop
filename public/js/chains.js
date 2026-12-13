import { api } from "./api.js";
import { toast } from "./ui.js";

let loaded = false;
let loading = false;
let lastChains = [];
let includeAirlabs = false;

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
  if (node.ghost) return planeIcon();
  const staff = String(node.staffId || "");
  const initials = staff && !staff.includes("•") ? staff.slice(-2) : "FO";
  return `<span>${escapeHtml(initials)}</span>`;
}

function nodeCard(node, index) {
  const ghost = Boolean(node.ghost);
  const staff = node.staffId || "Staff ID not linked";
  const route = node.route || "Route TBC";
  const dates = rangeText(node.startDate, node.endDate);
  const wants = node.wantsLabel || "Open to anything";
  const copyButton =
    !ghost && node.staffVisible && node.staffId
      ? `<button class="chain-copy-staff" type="button" data-copy-staff="${escapeHtml(node.staffId)}" title="Copy staff number">Copy staff</button>`
      : "";
  const badges = [
    node.isYours ? '<span class="chain-you">You</span>' : "",
    ghost ? '<span class="chain-ghost-badge">Airlabs schedule</span>' : "",
    node.freighter ? '<span class="chain-freighter">Freighter (DWC)</span>' : ""
  ]
    .filter(Boolean)
    .join("");
  const kicker = ghost ? "Airlabs flight" : "Market offer";
  const staffLine = ghost
    ? node.flightNumber
      ? `EK${String(node.flightNumber).replace(/^EK/i, "")}`
      : "Scheduled flight"
    : `Staff ${staff}`;
  const foot = ghost
    ? '<span class="chain-node-note">Find the operating pilot and request it on the company app.</span>'
    : `<span class="chain-node-duty">${node.dutyCode ? `Duty ${escapeHtml(node.dutyCode)}` : ""}</span>${copyButton}`;
  return `
    <div class="chain-node chain-node-${index}${ghost ? " chain-node--ghost" : ""}" data-node-key="${escapeHtml(node.key)}">
      <div class="chain-node-glow" aria-hidden="true"></div>
      <div class="chain-node-top">
        <span class="chain-avatar">${nodeAvatar(node)}</span>
        <div class="chain-node-identity">
          <span class="chain-node-kicker">${kicker}</span>
          <strong class="chain-node-staff">${escapeHtml(staffLine)}</strong>
        </div>
        <div class="chain-node-badges">${badges}</div>
      </div>
      <div class="chain-node-route">${escapeHtml(route)}</div>
      <div class="chain-node-dates">${escapeHtml(dates)}</div>
      <div class="chain-node-wants"><span>Wants</span>${escapeHtml(wants)}</div>
      <div class="chain-node-foot">${foot}</div>
    </div>
  `;
}

const ARC_PATHS = {
  "0:1": "M 300 168 C 228 206 180 266 166 306",
  "1:0": "M 166 306 C 180 266 228 206 300 168",
  "1:2": "M 232 386 C 306 432 388 432 462 386",
  "2:1": "M 462 386 C 388 432 306 432 232 386",
  "2:0": "M 488 302 C 512 238 424 174 348 148",
  "0:2": "M 348 148 C 424 174 512 238 488 302"
};

function legCard(link, nodeMap) {
  const giver = nodeMap.get(link.from);
  const wanter = nodeMap.get(link.to);
  const status = link.status === "fit" ? "Perfect link" : link.status === "possible" ? "Possible link" : "Open to anything";
  const label = `${giver?.route || "Duty"} → ${wanter?.route || "wanted"}`;
  return `
    <div class="chain-leg">
      <div class="chain-leg-top">
        <span class="chain-leg-status">${escapeHtml(status)}</span>
        <span class="chain-leg-route">${escapeHtml(label)}</span>
      </div>
      <p class="chain-leg-reason">${escapeHtml(link.reason || "")}</p>
    </div>
  `;
}

function chainCard(chain, index) {
  const nodeMap = new Map(chain.nodes.map((node) => [node.key, node]));
  const keyToIndex = new Map(chain.nodes.map((node, nodeIndex) => [node.key, nodeIndex]));
  const arcs = chain.links
    .map((link) => {
      const from = keyToIndex.get(link.from);
      const to = keyToIndex.get(link.to);
      const path = ARC_PATHS[`${from}:${to}`];
      if (!path) return "";
      const speculative = link.speculative ? " is-speculative" : "";
      return `<path class="chain-arc${speculative}" d="${path}" style="stroke:url(#chain-grad-${index})" marker-end="url(#chain-arrow-${index})" />`;
    })
    .join("");
  const legs = chain.links.map((link) => legCard(link, nodeMap)).join("");
  const ghostCount = Number(chain.ghostCount || 0);
  const subtitle = `${chain.nodes.length - ghostCount} market offer${chain.nodes.length - ghostCount === 1 ? "" : "s"}${
    ghostCount ? ` · ${ghostCount} Airlabs` : ""
  }`;
  return `
    <article class="chain-card" data-chain-id="${escapeHtml(chain.id)}">
      <div class="chain-top">
        <div class="chain-title">
          <span class="chain-index">CHAIN ${String(index + 1).padStart(2, "0")}</span>
          <strong>${ghostCount ? "Speculative constellation" : "Three-way constellation"}</strong>
          <span class="chain-sub">${escapeHtml(subtitle)}</span>
        </div>
        <div class="chain-actions">
          <span class="chain-score">${ghostCount ? "Airlabs glue" : "Market only"}</span>
          <button class="chain-copy" type="button" data-copy-chain="${escapeHtml(chain.id)}">Copy chain</button>
        </div>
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
        ${chain.nodes.map((node, nodeIndex) => nodeCard(node, nodeIndex)).join("")}
      </div>
      <div class="chain-legs">${legs}</div>
      <div class="chain-footer">
        <span class="chain-legend">
          <span><i class="solid"></i> Market offer</span>
          ${ghostCount ? '<span><i class="dashed"></i> Airlabs extra</span>' : ""}
        </span>
        <span>Discovery only — verify dates, duties and approvals on the company platform.</span>
      </div>
    </article>
  `;
}

function renderLoading() {
  const list = document.getElementById("chainsList");
  if (!list) return;
  list.innerHTML = `
    <div class="chain-empty chain-loading">
      <div class="chain-loading-orbit" aria-hidden="true"><span></span><span></span><span></span></div>
      <p class="chains-eyebrow">Mapping the sky</p>
      <h3>Finding three-way constellations…</h3>
      <p>Checking every active Market offer and the links between them.</p>
    </div>
  `;
}

function renderEmpty() {
  const list = document.getElementById("chainsList");
  if (!list) return;
  list.innerHTML = `
    <div class="chain-empty">
      <div class="chain-empty-orbit" aria-hidden="true"><span></span><span></span><span></span></div>
      <p class="chains-eyebrow">No constellation found</p>
      <h3>No 3-way chains right now</h3>
      <p>Try again in a moment, or tick <strong>Include Airlabs extra flights</strong> to use the schedule as speculative glue.</p>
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
      <p>${escapeHtml(message || "Try refreshing the chains.")}</p>
      <button class="button primary small" type="button" id="chainsRetry">Try again</button>
    </div>
  `;
  document.getElementById("chainsRetry")?.addEventListener("click", () => refreshChains(true));
}

function updateStats(data) {
  const node = document.getElementById("chainsStats");
  if (!node) return;
  const stats = data?.stats;
  if (!stats) {
    node.textContent = "";
    return;
  }
  node.textContent = `${stats.offers} offers · ${stats.edges} links · ${stats.chains} chain${stats.chains === 1 ? "" : "s"}${
    stats.ghosts ? ` · ${stats.ghosts} Airlabs` : ""
  }`;
}

function updateAlert(data) {
  const alert = document.getElementById("chainsAlert");
  if (!alert) return;
  const parts = [];
  if (includeAirlabs) {
    parts.push(
      "<strong>Airlabs extra flights are speculative.</strong> They are schedule-only, not Market offers. Find the pilot on the company app and ask."
    );
  }
  if (data?.freeze?.active) {
    parts.push("<strong>Roster freeze is active.</strong> Only duties that are exactly identical in days can be swapped. Treat chains as discovery.");
  }
  if (!parts.length) {
    alert.hidden = true;
    alert.innerHTML = "";
    return;
  }
  alert.hidden = false;
  alert.innerHTML = parts.join(" ");
}

async function copyText(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    toast(message);
  } catch {
    toast("Could not copy. Select it manually.");
  }
}

function chainText(chain) {
  const lines = ["CrewSouk 3-way chain"];
  chain.nodes.forEach((node, index) => {
    const who = node.ghost
      ? `Airlabs ${node.flightNumber || "flight"} (pilot unknown)`
      : `Staff ${node.staffId || "not linked"}`;
    const route = node.route || "route needs confirmation";
    const dates = rangeText(node.startDate, node.endDate);
    const wants = node.wantsLabel ? ` — wants ${node.wantsLabel}` : "";
    lines.push(`${index + 1}. ${who}: ${route}, ${dates}${wants}`);
  });
  lines.push("");
  lines.push("Verify every duty, date and staff number, then request the swap on the company platform.");
  return lines.join("\n");
}

export function refreshChains(force = false) {
  if (loading) return;
  const list = document.getElementById("chainsList");
  if (!list) return;
  const checkbox = document.getElementById("chainsIncludeAirlabs");
  includeAirlabs = Boolean(checkbox?.checked);
  if (loaded && !force) return;
  loading = true;
  renderLoading();
  api
    .get(`/api/chains?airlabs=${includeAirlabs ? 1 : 0}`)
    .then((data) => {
      loaded = true;
      lastChains = Array.isArray(data?.chains) ? data.chains : [];
      updateStats(data);
      updateAlert(data);
      if (!lastChains.length) {
        renderEmpty();
        return;
      }
      list.innerHTML = lastChains.map((chain, index) => chainCard(chain, index)).join("");
    })
    .catch((error) => {
      updateStats(null);
      updateAlert(null);
      if (error?.status === 402) {
        renderLocked();
        return;
      }
      renderError(error?.message || "Try refreshing the chains.");
    })
    .finally(() => {
      loading = false;
    });
}

export function initChains() {
  document.getElementById("chainsRefresh")?.addEventListener("click", () => {
    loaded = false;
    refreshChains(true);
  });
  document.getElementById("chainsIncludeAirlabs")?.addEventListener("change", () => {
    loaded = false;
    refreshChains(true);
  });
  document.getElementById("chainsList")?.addEventListener("click", (event) => {
    const copyChain = event.target.closest("[data-copy-chain]");
    if (copyChain) {
      const chain = lastChains.find((item) => item.id === copyChain.dataset.copyChain);
      if (chain) void copyText(chainText(chain), "Chain copied.");
      return;
    }
    const copyStaff = event.target.closest("[data-copy-staff]");
    if (copyStaff) {
      void copyText(copyStaff.dataset.copyStaff || "", "Staff number copied.");
    }
  });
}
