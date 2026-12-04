import { api } from "./api.js";
import { errorText, setFormError, toast } from "./ui.js";

let referralId = "";
let initialized = false;

export function initReferral() {
  if (initialized) return;
  initialized = true;
  document.getElementById("inviteFriendButton").addEventListener("click", openModal);
  document.getElementById("closeInviteModal").addEventListener("click", closeModal);
  document.getElementById("inviteModal").addEventListener("click", (event) => {
    if (event.target.id === "inviteModal") closeModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeModal();
  });
  document.getElementById("inviteFriendForm").addEventListener("submit", sendInvite);
  document.getElementById("copyFriendInvite").addEventListener("click", copyInvite);
  document.getElementById("copyFriendInviteLink").addEventListener("click", copyInviteLink);
}

export function setReferralAccount(account) {
  referralId = account?.referralId || "";
  const button = document.getElementById("inviteFriendButton");
  if (!button) return;
  button.hidden = !referralId;
  document.getElementById("headerReferralId").textContent = referralId || "Invite";
  document.getElementById("inviteModalReferralId").textContent = referralId || "Not assigned";
}

function openModal() {
  document.getElementById("inviteModal").hidden = false;
  document.getElementById("inviteTarget").focus();
}

function closeModal() {
  const modal = document.getElementById("inviteModal");
  if (modal) modal.hidden = true;
}

async function sendInvite(event) {
  event.preventDefault();
  const errorNode = document.getElementById("inviteFriendError");
  setFormError(errorNode, null);
  const target = document.getElementById("inviteTarget").value.trim();
  const result = document.getElementById("inviteFriendResult");
  const button = event.currentTarget.querySelector("button[type='submit']");
  button.disabled = true;
  try {
    const response = await api.post("/api/referrals/invite", { target });
    document.getElementById("inviteFriendResultTitle").textContent = response.emailSent
      ? "Invitation sent"
      : "Invitation created";
    document.getElementById("inviteFriendCode").textContent = response.code;
    const linkNode = document.getElementById("inviteFriendLink");
    const inviteUrl =
      response.inviteUrl ||
      new URL(`/invite/${encodeURIComponent(response.code)}`, location.origin).toString();
    linkNode.href = inviteUrl;
    linkNode.textContent = inviteUrl;
    const binding = response.staffNumber
      ? ` This invitation is bound to staff number ${response.staffNumber}.`
      : "";
    document.getElementById("inviteFriendDelivery").textContent =
      (response.emailSent
        ? "The invitation email was sent. The link and code are also shown once here."
        : response.delivery === "not_configured"
          ? "Email delivery is not configured. Copy the invitation link and share it privately."
          : "Email delivery failed. Copy the invitation link and share it privately.") + binding;
    result.hidden = false;
    toast(response.emailSent ? "Invitation email sent." : "Invitation created. Share the link privately.");
  } catch (error) {
    setFormError(errorNode, error);
  } finally {
    button.disabled = false;
  }
}

async function copyInvite() {
  const text = document.getElementById("inviteFriendCode").textContent;
  try {
    await navigator.clipboard.writeText(text);
    toast("Invite code copied.");
  } catch {
    toast("Could not copy. Select the code manually.", "error");
  }
}

async function copyInviteLink() {
  const url = document.getElementById("inviteFriendLink").href;
  try {
    await navigator.clipboard.writeText(url);
    toast("Invitation link copied.");
  } catch {
    toast("Could not copy. Select the link manually.", "error");
  }
}

void errorText;
