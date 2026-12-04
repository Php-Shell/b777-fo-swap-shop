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
  card.appendChild(identity);

  const badges = el("div", { class: "referral-badges" });
  if (node.id === data.currentUserId) badges.appendChild(badge("You", "neutral"));
  badges.appendChild(badge(node.role === "admin" ? "Admin" : "Crew", node.role === "admin" ? "possible" : "neutral"));
  if (node.verified) badges.appendChild(badge("Verified", "fit"));
  if (!node.active) badges.appendChild(badge("Inactive", "conflict"));
  card.appendChild(badges);
  return card;
}

function treeNode(node, data, depth) {
  const li = el("li", {
    class: "referral-tree-node",
    dataset: { userId: String(node.id) },
    attrs: { role: "treeitem", "aria-level": String(depth) }
  });
  if (!node.children?.length) {
    const row = el(
      "div",
      { class: "referral-row" },
      el("span", {
        class: "referral-chevron referral-chevron-placeholder",
        attrs: { "aria-hidden": "true" }
      }),
      personCard(node, data)
    );
    li.appendChild(row);
    return li;
  }
  const details = el("details", { class: "referral-branch" });
  details.open = true;
  const summary = el("summary", { class: "referral-summary" });
  const chevron = el("span", { class: "referral-chevron", attrs: { "aria-hidden": "true" } });
  chevron.innerHTML = chevronSvg();
  summary.append(chevron, personCard(node, data));
  details.appendChild(summary);
  const children = el("ul", { class: "referral-children", attrs: { role: "group" } });
  for (const child of node.children) children.appendChild(treeNode(child, data, depth + 1));
  details.appendChild(children);
  li.appendChild(details);
  return li;
}

function renderTree(data) {
  const container = document.getElementById("referralTree");
  if (!container) return;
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
  refreshReferralTree();
}
