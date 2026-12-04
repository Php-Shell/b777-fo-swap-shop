import { api } from "./api.js";
import { clear, el, errorText, toast } from "./ui.js";

const SHIRTS = ["#2f93a4", "#0f3345", "#7a5a12", "#456b8a", "#5b7a62", "#7a4a5a", "#2f6b76"];
const SKINS = ["#f2c9a0", "#e0ac7e", "#c68a5e", "#a96b46", "#8a5235"];
const HAIR = ["#2b2118", "#3d2a1b", "#5a3a22", "#1f1b17", "#4a3223"];

let initialized = false;
let loading = false;

function chevronSvg() {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
}

function avatarSvg(node) {
  const id = Number(node.id) || 0;
  const shirt = SHIRTS[id % SHIRTS.length];
  const skin = SKINS[(id * 3) % SKINS.length];
  const hair = HAIR[(id * 7) % HAIR.length];
  return `
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <circle cx="24" cy="24" r="23" fill="var(--surface-2)" stroke="var(--line)"/>
      <path d="M9 43c1.4-7.5 7.5-11.5 15-11.5S37.6 35.5 39 43" fill="${shirt}"/>
      <circle cx="24" cy="18.5" r="7.5" fill="${skin}"/>
      <path d="M16.5 17.5c.4-5.5 3.4-8.5 7.5-8.5s7.1 3 7.5 8.5c-1.2-2.4-2.6-3.5-4.2-3.8-1.4 2-4.3 2-6.6 0-1.6.3-3 1.4-4.2 3.8Z" fill="${hair}"/>
      <circle cx="21" cy="18.8" r="0.8" fill="#2b2118"/>
      <circle cx="27" cy="18.8" r="0.8" fill="#2b2118"/>
    </svg>
  `;
}

function joinedLabel(iso) {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "Unknown";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric"
  }).format(date);
}

function badge(text, kind) {
  return el("span", { class: `badge ${kind}`, text });
}

function personCard(node, data) {
  const card = el("div", {
    class: `referral-person${node.role === "admin" ? " is-admin" : ""}${
      node.active ? "" : " is-inactive"
    }`
  });
  const avatar = el("span", {
    class: `referral-avatar${node.role === "admin" ? " is-admin" : ""}`,
    attrs: { "aria-hidden": "true" }
  });
  avatar.innerHTML = avatarSvg(node);
  card.appendChild(avatar);

  const identity = el("div", { class: "referral-identity" });
  identity.appendChild(
    el(
      "div",
      { class: "referral-name-row" },
      el("strong", { text: node.displayName }),
      el("span", { class: "referral-username", text: `@${node.username}` })
    )
  );
  identity.appendChild(
    el(
      "div",
      { class: "referral-meta" },
      el("span", { text: `Staff ${node.staffNumber || "—"}` }),
      el("span", { text: `Referral ${node.referralId || "—"}` }),
      el("span", { text: `Joined ${joinedLabel(node.createdAt)}` })
    )
  );
  const inviteBits = [];
  if (node.invite) {
    inviteBits.push(
      node.invite.codeHint ? `Invited via ••${node.invite.codeHint}` : "Invited via code"
    );
    if (node.invite.label) inviteBits.push(node.invite.label);
    if (node.invite.inviterName) inviteBits.push(`by ${node.invite.inviterName}`);
  } else if (node.referrerName) {
    inviteBits.push(`Referred by ${node.referrerName}`);
  }
  if (inviteBits.length) {
    identity.appendChild(
      el("p", { class: "referral-invite", text: inviteBits.join(" · ") })
    );
  }
  const badges = el("div", { class: "referral-badges" });
  if (node.id === data.currentUserId) badges.appendChild(badge("You", "neutral"));
  badges.appendChild(badge(node.role === "admin" ? "Admin" : "Crew", node.role === "admin" ? "possible" : "neutral"));
  if (node.verified) badges.appendChild(badge("Verified", "fit"));
  if (!node.active) badges.appendChild(badge("Inactive", "conflict"));
  identity.appendChild(badges);
  card.appendChild(identity);
  return card;
}

function centerTreeRoot() {
  const tree = document.getElementById("referralTree");
  const root = tree?.querySelector(".referral-tree-root > .referral-tree-node");
  if (!tree || !root) return;
  if (tree.scrollWidth <= tree.clientWidth + 2) return;
  const treeRect = tree.getBoundingClientRect();
  const rootRect = root.getBoundingClientRect();
  const rootCenter = rootRect.left + rootRect.width / 2 - treeRect.left + tree.scrollLeft;
  tree.scrollLeft = Math.max(0, rootCenter - tree.clientWidth / 2);
}

function drawBuses() {
  for (const children of document.querySelectorAll("#referralTree .referral-children")) {
    if (children.closest(".is-collapsed")) continue;
    const cards = Array.from(children.children)
      .map((li) => li.querySelector(":scope > .referral-node-wrap > .referral-person"))
      .filter(Boolean);
    if (!cards.length) continue;
    const containerRect = children.getBoundingClientRect();
    if (!containerRect.width) continue;
    const first = cards[0].getBoundingClientRect();
    const last = cards[cards.length - 1].getBoundingClientRect();
    const start = first.left + first.width / 2 - containerRect.left;
    const end = last.left + last.width / 2 - containerRect.left;
    children.style.setProperty("--bus-left", `${Math.round(start)}px`);
    children.style.setProperty("--bus-width", `${Math.max(0, Math.round(end - start))}px`);
  }
}

function treeNode(node, data, depth) {
  const li = el("li", {
    class: `referral-tree-node${node.children?.length ? " has-children" : ""}`,
    dataset: { userId: String(node.id) },
    attrs: { role: "treeitem", "aria-level": String(depth) }
  });
  const wrap = el("div", { class: "referral-node-wrap" }, personCard(node, data));
  if (node.children?.length) {
    const toggle = el("button", {
      class: "referral-toggle",
      type: "button",
      attrs: {
        "aria-expanded": "true",
        "aria-label": `Collapse referrals for ${node.displayName}`,
        title: "Collapse referrals"
      }
    });
    toggle.innerHTML = chevronSvg();
    const children = el("ul", { class: "referral-children", attrs: { role: "group" } });
    for (const child of node.children) children.appendChild(treeNode(child, data, depth + 1));
    toggle.addEventListener("click", () => {
      const collapsed = li.classList.toggle("is-collapsed");
      toggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
      toggle.setAttribute(
        "aria-label",
        `${collapsed ? "Expand" : "Collapse"} referrals for ${node.displayName}`
      );
      toggle.setAttribute("title", collapsed ? "Expand referrals" : "Collapse referrals");
      if (!collapsed) requestAnimationFrame(drawBuses);
    });
    wrap.appendChild(toggle);
    li.append(wrap, children);
  } else {
    li.appendChild(wrap);
  }
  return li;
}

function renderTree(data) {
  const container = document.getElementById("referralTree");
  if (!container) return;
  const signature = JSON.stringify(data);
  if (container.dataset.treeSignature === signature) {
    if (!container.closest("[hidden]")) {
      requestAnimationFrame(() => {
        drawBuses();
        centerTreeRoot();
      });
    }
    return;
  }
  container.dataset.treeSignature = signature;
  const previousScroll = container.scrollLeft;
  const hadRendered = container.dataset.treeRendered === "1";
  clear(container);
  const count = document.getElementById("referralTreeCount");
  if (count) count.textContent = String(data.stats?.total || 0);
  const summary = document.getElementById("referralTreeSummary");
  if (summary) {
    const stats = data.stats || {};
    summary.textContent = `${stats.total || 0} accounts · ${stats.roots || 0} root${
      stats.roots === 1 ? "" : "s"
    } · depth ${stats.maxDepth || 0} · ${stats.verified || 0} verified · ${
      stats.inviteLinked || 0
    } joined via code.`;
  }
  if (!data.roots?.length) {
    container.appendChild(
      el("div", { class: "empty-state", text: "No crew accounts found yet." })
    );
    return;
  }
  const list = el("ul", { class: "referral-tree-root", attrs: { role: "group" } });
  for (const root of data.roots) list.appendChild(treeNode(root, data, 1));
  container.appendChild(list);
  container.dataset.treeRendered = "1";
  requestAnimationFrame(() => {
    drawBuses();
    if (hadRendered && previousScroll > 0) container.scrollLeft = previousScroll;
    else centerTreeRoot();
  });
  setTimeout(() => {
    drawBuses();
    if (!(hadRendered && previousScroll > 0)) centerTreeRoot();
  }, 140);
}

export async function refreshReferralTree(showToast = false) {
  if (loading) return;
  const container = document.getElementById("referralTree");
  if (!container) return;
  loading = true;
  const errorNode = document.getElementById("referralTreeError");
  if (errorNode) errorNode.textContent = "";
  try {
    const data = await api.get("/api/admin/referral-tree");
    renderTree(data);
    if (showToast) toast(`Referral tree refreshed: ${data.stats?.total || 0} accounts.`);
  } catch (error) {
    clear(container);
    container.appendChild(el("div", { class: "empty-state", text: errorText(error) }));
    if (errorNode) errorNode.textContent = errorText(error);
  } finally {
    loading = false;
  }
}

export function initReferralTree() {
  if (initialized) return;
  initialized = true;
  document
    .getElementById("refreshReferralTree")
    ?.addEventListener("click", () => refreshReferralTree(true));
  window.addEventListener("resize", () => requestAnimationFrame(() => {
    drawBuses();
    centerTreeRoot();
  }));
  refreshReferralTree();
}
