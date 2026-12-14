import { api } from "./api.js";
import {
  badge,
  clear,
  el,
  errorText,
  formatDateTime,
  relativeTime,
  setFormError,
  toast
} from "./ui.js";

let initialized = false;
let activeReset = null;

export function initAccounts() {
  if (initialized) return;
  initialized = true;
  document.getElementById("inviteForm").addEventListener("submit", createInvitation);
  document.getElementById("copyInviteCode").addEventListener("click", () => copyCode("inviteCode"));
  document.getElementById("copyResetCode").addEventListener("click", () => copyCode("resetCodeOutput"));
  document.getElementById("emailResetCode").addEventListener("click", emailResetCode);
  refreshAccounts();
}

export async function refreshAccounts(silent = false) {
  try {
    const [usersData, invitesData] = await Promise.all([
      api.get("/api/admin/users"),
      api.get("/api/admin/invites")
    ]);
    renderUsers(usersData.users || []);
    renderInvites(invitesData.invites || []);
  } catch (error) {
    if (!silent) {
      const node = document.getElementById("inviteError");
      if (node) node.textContent = errorText(error);
    }
  }
}

async function createInvitation(event) {
  event.preventDefault();
  const errorNode = document.getElementById("inviteError");
  setFormError(errorNode, null);
  const button = event.currentTarget.querySelector("button[type='submit']");
  button.disabled = true;
  try {
    const created = await api.post("/api/admin/invites", {
      label: document.getElementById("inviteLabel").value,
      invitedTo: document.getElementById("inviteInvitedTo")?.value || "",
      maxUses: Number(document.getElementById("inviteMaxUses").value),
      expiresInDays: Number(document.getElementById("inviteExpiryDays").value)
    });
    showSecret("inviteResult", "inviteCode", created.code);
    toast("Invitation created. Copy the code now; it will not be shown again.");
    const invitedTo = document.getElementById("inviteInvitedTo");
    if (invitedTo) invitedTo.value = "";
    await refreshAccounts();
  } catch (error) {
    setFormError(errorNode, error);
  } finally {
    button.disabled = false;
  }
}

function renderInvites(invites) {
  const container = document.getElementById("inviteList");
  clear(container);
  if (!invites.length) {
    container.appendChild(el("p", { class: "empty-state", text: "No invitations created yet." }));
    return;
  }
  for (const invite of invites) {
    const redemptions = invite.redemptions || [];
    const redeemed = redemptions.length
      ? redemptions
          .map(
            (item) =>
              `${item.displayName || item.display_name} (@${item.username}) · ${
                item.hasLoggedIn || item.lastLoginAt
                  ? `logged in ${formatDateTime(item.lastLoginAt)}`
                  : "account created, never logged in"
              }`
          )
          .join(", ")
      : "No redemptions yet";
    const creator = `${invite.createdBy || "unknown"}${invite.createdByUsername ? ` (@${invite.createdByUsername})` : ""}`;
    const openedText = invite.opened
      ? `Opened ${invite.openCount}×${invite.openedAt ? ` • first ${formatDateTime(invite.openedAt)}` : ""}${invite.lastOpenedAt && invite.lastOpenedAt !== invite.openedAt ? ` • last ${formatDateTime(invite.lastOpenedAt)}` : ""}`
      : "Not opened yet";
    const item = el(
      "div",
      { class: "account-item" },
      el(
        "div",
        { class: "account-meta" },
        el("strong", { text: invite.label || "Untitled invitation" }),
        el("span", {
          text: `Referral ID ${invite.referralId || "not assigned"} • code ending ••••-${invite.codeHint}${invite.staffNumber ? ` • staff ${invite.staffNumber}` : ""}`
        }),
        el("span", { text: `To: ${invite.invitedTo || invite.staffNumber || "not specified"}` }),
        el("span", { text: `${invite.uses} / ${invite.maxUses} uses • expires ${formatDateTime(invite.expiresAt)}` }),
        el("span", { text: `Created by ${creator} • ${relativeTime(invite.createdAt)}` }),
        el("span", { class: "fine-print", text: openedText }),
        el("span", { class: "fine-print", text: `Redeemed by: ${redeemed}` })
      ),
      el(
        "div",
        { class: "action-row" },
        badge(invite.status, invite.status === "active" ? "fit" : "possible"),
        invite.status === "active"
          ? el(
              "button",
              {
                class: "button danger small",
                type: "button",
                onclick: async () => {
                  try {
                    await api.post(`/api/admin/invites/${invite.id}/revoke`, {});
                    toast("Invitation revoked.");
                    refreshAccounts();
                  } catch (error) {
                    toast(errorText(error), "error");
                  }
                }
              },
              "Revoke"
            )
          : null
      )
    );
    container.appendChild(item);
  }
}

function renderUsers(users) {
  const container = document.getElementById("userList");
  clear(container);
  if (!users.length) {
    container.appendChild(el("p", { class: "empty-state", text: "No accounts found." }));
    return;
  }
  for (const user of users) {
    const invited = user.inviteLabel
      ? `Invited via ${user.inviteLabel}${user.invitedBy ? ` by ${user.invitedBy}` : ""}`
      : "Local/bootstrap account";
    const item = el(
      "div",
      { class: "account-item" },
      el(
        "div",
        { class: "account-meta" },
        el("strong", { text: `${user.displayName} (@${user.username})` }),
        el("span", { text: `Role: ${user.role} • ${user.active ? "active" : "disabled"}` }),
        el("span", { text: invited }),
        el("span", { text: `Last login: ${user.lastLoginAt ? formatDateTime(user.lastLoginAt) : "never"}` })
      ),
      el(
        "div",
        { class: "action-row" },
        badge(user.role, user.role === "admin" ? "conflict" : "neutral"),
        el(
          "button",
          {
            class: "button secondary small",
            type: "button",
            onclick: () => createResetCode(user)
          },
          "Create reset code"
        )
      )
    );
    container.appendChild(item);
  }
}

async function createResetCode(user) {
  try {
    const reset = await api.post(`/api/admin/users/${user.id}/reset-code`, {});
    const staffNumber = /^\d{6}$/.test(String(user.username || "")) ? String(user.username) : null;
    const email = staffNumber ? `s${staffNumber}@emirates.com` : null;
    activeReset = { userId: user.id, code: reset.code, email };
    document.getElementById("resetUserName").textContent = `${user.displayName} (@${user.username})`;
    const emailButton = document.getElementById("emailResetCode");
    emailButton.hidden = !email;
    emailButton.textContent = email ? `Email to ${email}` : "Email reset code";
    showSecret("resetResult", "resetCodeOutput", reset.code);
    toast("Reset code created. It expires in 30 minutes and is shown once.");
  } catch (error) {
    toast(errorText(error), "error");
  }
}

async function emailResetCode() {
  const button = document.getElementById("emailResetCode");
  if (!activeReset?.code || !activeReset?.userId) return;
  const original = button.textContent;
  button.disabled = true;
  button.textContent = "Sending…";
  try {
    const result = await api.post(`/api/admin/users/${activeReset.userId}/reset-code/email`, {
      code: activeReset.code
    });
    toast(`Reset email sent to ${result.to}.`);
  } catch (error) {
    toast(errorText(error), "error");
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

function showSecret(wrapperId, codeId, code) {
  document.getElementById(wrapperId).hidden = false;
  document.getElementById(codeId).textContent = code;
}

async function copyCode(id) {
  const text = document.getElementById(id).textContent;
  try {
    await navigator.clipboard.writeText(text);
    toast("Code copied.");
  } catch {
    toast("Could not copy automatically. Select the code and copy it manually.", "error");
  }
}
