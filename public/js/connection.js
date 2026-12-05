import { api } from "./api.js";
import {
  badge,
  clear,
  el,
  errorText,
  formatDateTime,
  setFormError,
  toast
} from "./ui.js";

let initialized = false;
let currentState = null;
let pollTimer = null;

export function initConnection() {
  if (initialized) return;
  initialized = true;
  document.getElementById("demoReplayButton").addEventListener("click", replayDemo);
  document.getElementById("manualMarketForm").addEventListener("submit", uploadManualMarket);
  document.getElementById("waAckForm").addEventListener("submit", saveAcknowledgement);
  document.getElementById("waStartButton").addEventListener("click", () => command("start"));
  document.getElementById("waRestartButton").addEventListener("click", () => command("restart"));
  document.getElementById("waStopButton").addEventListener("click", () => command("stop"));
  document.getElementById("waRefreshGroupsButton").addEventListener("click", () => command("catchup"));
  document.getElementById("waConfirmGroupButton").addEventListener("click", confirmGroup);
  refreshConnection();
  pollTimer = setInterval(() => {
    const reviewView = document.getElementById("view-review");
    if (reviewView && !reviewView.hidden) refreshConnection(true);
  }, 6000);
}

export async function refreshConnection(silent = false) {
  try {
    const state = await api.get("/api/admin/connection");
    currentState = state;
    renderConnection(state);
  } catch (error) {
    if (!silent) {
      const node = document.getElementById("waStatus");
      clear(node);
      node.textContent = errorText(error);
    }
  }
}

function stateLine(label, value) {
  return el(
    "div",
    { class: "state-line" },
    el("span", { text: label }),
    el("span", { text: value })
  );
}

function renderConnection(state) {
  const statusNode = document.getElementById("waStatus");
  clear(statusNode);
  if (!state.enabled) {
    statusNode.appendChild(el("div", { class: "state-line" }, el("strong", { text: "Disabled" }), el("span", { text: "Off by default" })));
    statusNode.appendChild(el("p", { class: "fine-print", text: state.message }));
    document.getElementById("waQrWrap").hidden = true;
    document.getElementById("waGroupsWrap").hidden = true;
    document.getElementById("waStartButton").disabled = true;
    document.getElementById("waRestartButton").disabled = true;
    document.getElementById("waStopButton").disabled = true;
    document.getElementById("waRefreshGroupsButton").disabled = true;
    return;
  }
  document.getElementById("waStartButton").disabled = false;
  document.getElementById("waRestartButton").disabled = false;
  document.getElementById("waStopButton").disabled = false;
  document.getElementById("waRefreshGroupsButton").disabled = false;
  statusNode.appendChild(
    el(
      "div",
      { class: "state-line" },
      el("strong", {}, el("span", { class: `status-dot ${statusClass(state.status)}` }), labelStatus(state.status)),
      el("span", { text: state.selectedGroupName || "No group confirmed" })
    )
  );
  if (state.status === "disconnected" || state.status === "error") {
    statusNode.appendChild(
      el("div", { class: "state-line" }, el("span", { text: "Disconnected since" }), el("span", { text: formatDateTime(state.disconnectedAt) }))
    );
  }
  if (state.status === "connected" || state.status === "catching_up") {
    statusNode.appendChild(
      el("div", { class: "state-line" }, el("span", { text: "Last message seen" }), el("span", { text: formatDateTime(state.lastMessageAt || state.lastSeenAt) }))
    );
  }
  if (state.status === "catching_up") {
    statusNode.appendChild(el("p", { class: "warning-line", text: "Catching up with bounded history. Coverage is not gap-free." }));
  }
  if (state.possibleGap) {
    statusNode.appendChild(el("p", { class: "warning-line", text: "Possible gap: reconnect or bounded catch-up may have missed events." }));
    if (state.gapStartedAt) {
      statusNode.appendChild(stateLine("Gap window starts", formatDateTime(state.gapStartedAt)));
    }
    if (state.status !== "disconnected" && state.status !== "error") {
      if (state.disconnectedAt) {
        statusNode.appendChild(
          stateLine("Last disconnection detected", formatDateTime(state.disconnectedAt))
        );
      }
      const gapReference = state.gapStartedAt || state.disconnectedAt;
      const reconnectedAfterGap =
        state.connectedAt &&
        (!gapReference ||
          new Date(state.connectedAt).getTime() >= new Date(gapReference).getTime());
      if (reconnectedAfterGap) {
        statusNode.appendChild(
          stateLine("Reconnection established", formatDateTime(state.connectedAt))
        );
      }
    }
    if (state.dailyCatchupEnabled && state.nextDailyCatchupAt) {
      const when =
        state.status === "connected" || state.status === "catching_up"
          ? formatDateTime(state.nextDailyCatchupAt)
          : `${formatDateTime(state.nextDailyCatchupAt)} (runs when connected)`;
      statusNode.appendChild(stateLine("Next 24h backfill", when));
    }
  }
  const resolvedAt = state.gapResolvedAt
    ? new Date(state.gapResolvedAt).getTime()
    : null;
  if (resolvedAt && Date.now() - resolvedAt < 24 * 60 * 60 * 1000) {
    const count = Number(state.gapResolvedCount || 0);
    statusNode.appendChild(
      el("p", {
        class: "success-line",
        text: `Gap filled on ${formatDateTime(state.gapResolvedAt)} — ${count} new event${count === 1 ? "" : "s"} caught up.`
      })
    );
  }
  if (!state.possibleGap && state.dailyCatchupEnabled && state.nextDailyCatchupAt) {
    statusNode.appendChild(
      stateLine("Next 24h backfill", formatDateTime(state.nextDailyCatchupAt))
    );
  }
  if (state.lastCatchupAt) {
    const count = Number(state.lastCatchupIngested || 0);
    const reason = state.lastCatchupReason ? ` (${state.lastCatchupReason})` : "";
    statusNode.appendChild(
      el("p", {
        class: "fine-print",
        text: `Last backfill ${formatDateTime(state.lastCatchupAt)}${reason} · ${count} new event${count === 1 ? "" : "s"}.`
      })
    );
  }
  if (state.mediaUnavailable) {
    statusNode.appendChild(el("p", { class: "warning-line", text: "Media unavailable for at least one event; review it before use." }));
  }
  if (state.errorCode) {
    statusNode.appendChild(el("p", { class: "warning-line", text: `State note: ${state.errorCode}` }));
  }
  if (state.status === "connected" && (state.matchingGroups || []).length === 0) {
    statusNode.appendChild(
      el("p", {
        class: "warning-line",
        text: `Connected, but no group matched "${state.groupNameExpected}". Check the exact group title under Runtime settings, then click Refresh matching groups.`
      })
    );
  }
  statusNode.appendChild(el("p", { class: "fine-print", text: state.coverage }));
  statusNode.appendChild(
    el("p", { class: "fine-print", text: `Only the confirmed group named "${state.groupNameExpected}" is processed.` })
  );
  document.getElementById("waAuthorization").checked = Boolean(state.authorizationAck);
  document.getElementById("waNotice").checked = Boolean(state.noticeAck);

  if (state.qrAvailable || state.status === "qr") {
    loadQr();
  } else {
    document.getElementById("waQrWrap").hidden = true;
  }

  const groups = state.matchingGroups || [];
  const wrap = document.getElementById("waGroupsWrap");
  const groupList = document.getElementById("waGroups");
  clear(groupList);
  wrap.hidden = groups.length === 0;
  for (const group of groups) {
    const radio = el("input", {
      type: "radio",
      name: "waGroup",
      value: group.groupId,
      checked: group.authorized || (!state.selectedGroupId && groups.length === 1)
    });
    groupList.appendChild(
      el(
        "label",
        { class: "group-choice" },
        radio,
        el(
          "span",
          {},
          el("strong", { text: group.name }),
          el("br"),
          el("span", { class: "fine-print", text: `Stable group ID saved on confirm • ${formatDateTime(group.discoveredAt)}` }),
          group.authorized ? el("div", {}, badge("Confirmed", "fit")) : null
        )
      )
    );
  }
}

function statusClass(status) {
  if (status === "connected") return "connected";
  if (status === "qr") return "qr";
  if (status === "error" || status === "disconnected") return "error";
  return "";
}

function labelStatus(status) {
  if (status === "catching_up") return "Catching up";
  if (status === "qr") return "Waiting for QR scan";
  if (status === "starting") return "Starting";
  return String(status || "disconnected").replaceAll("_", " ");
}

async function loadQr() {
  const wrap = document.getElementById("waQrWrap");
  const image = document.getElementById("waQr");
  try {
    const data = await api.get("/api/admin/whatsapp/qr");
    if (image.src !== data.dataUrl) image.src = data.dataUrl;
    wrap.hidden = false;
  } catch {
    wrap.hidden = true;
  }
}

async function saveAcknowledgement(event) {
  event.preventDefault();
  const authorization = document.getElementById("waAuthorization").checked;
  const memberNotice = document.getElementById("waNotice").checked;
  try {
    await api.post("/api/admin/whatsapp/ack", { authorization, memberNotice });
    toast("Authorization acknowledgement saved.");
    refreshConnection();
  } catch (error) {
    toast(errorText(error), "error");
  }
}

async function command(action) {
  try {
    await api.post("/api/admin/whatsapp/command", { command: action });
    const messages = {
      start: "Connector start requested.",
      stop: "Connector stop requested.",
      restart: "Connector restarting. A fresh QR appears if re-linking is required.",
      catchup: "Catch-up requested."
    };
    toast(messages[action] || "Connector command queued.");
    refreshConnection();
  } catch (error) {
    toast(errorText(error), "error");
  }
}

async function confirmGroup() {
  const selected = document.querySelector('input[name="waGroup"]:checked');
  if (!selected) {
    toast("Select a matching group first.", "error");
    return;
  }
  try {
    await api.post("/api/admin/whatsapp/group", { groupId: selected.value });
    toast("Stable group ID confirmed. Only this group will enter the pipeline.");
    refreshConnection();
  } catch (error) {
    toast(errorText(error), "error");
  }
}

async function replayDemo() {
  const button = document.getElementById("demoReplayButton");
  button.disabled = true;
  try {
    const result = await api.post("/api/admin/demo/replay", {});
    const inserted = (result.results || []).filter((row) => row.inserted).length;
    const skipped = (result.results || []).length - inserted;
    toast(`Demo replay queued ${inserted} new event${inserted === 1 ? "" : "s"}${skipped ? `, ${skipped} already seen` : ""}.`);
    window.dispatchEvent(new CustomEvent("data-changed", { detail: { reason: "demo-replay" } }));
  } catch (error) {
    toast(errorText(error), "error");
  } finally {
    button.disabled = false;
  }
}

async function uploadManualMarket(event) {
  event.preventDefault();
  const errorNode = document.getElementById("manualMarketError");
  setFormError(errorNode, null);
  const file = document.getElementById("manualMarketImage").files[0];
  const caption = document.getElementById("manualMarketCaption").value;
  if (!file) {
    setFormError(errorNode, { code: "image_required" });
    return;
  }
  const formNode = event.currentTarget;
  const button = formNode.querySelector("button[type='submit']");
  button.disabled = true;
  try {
    const form = new FormData();
    form.append("kind", "market");
    form.append("image", file);
    form.append("caption", caption);
    await api.upload("/api/uploads", form);
    formNode.reset();
    toast("Manual upload queued. OCR and review are required before publishing.");
    window.dispatchEvent(new CustomEvent("data-changed", { detail: { reason: "manual-upload" } }));
  } catch (error) {
    setFormError(errorNode, error);
  } finally {
    button.disabled = false;
  }
}
