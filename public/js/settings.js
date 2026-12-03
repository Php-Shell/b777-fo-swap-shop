import { api } from "./api.js";
import { refreshConnection } from "./connection.js";
import { confirmAction, setFormError, toast } from "./ui.js";

let initialized = false;
let current = {};
let saving = false;

export function initSettings() {
  if (initialized) return;
  initialized = true;
  const form = document.getElementById("runtimeSettingsForm");
  form.addEventListener("change", (event) => {
    const input = event.target.closest("[data-setting]");
    if (input) saveOne(input);
  });
  refreshSettings();
}

export async function refreshSettings(silent = false) {
  const form = document.getElementById("runtimeSettingsForm");
  if (!form) return;
  if (form.contains(document.activeElement)) return;
  try {
    const data = await api.get("/api/admin/settings");
    const settings = data.settings || {};
    current = {};
    for (const [key, meta] of Object.entries(settings)) {
      current[key] = meta.value;
      const input = form.querySelector(`[data-setting="${key}"]`);
      if (!input) continue;
      if (input.type === "checkbox") input.checked = Boolean(meta.value);
      else input.value = String(meta.value);
      if (meta.min !== null && meta.min !== undefined) input.min = String(meta.min);
      if (meta.max !== null && meta.max !== undefined) input.max = String(meta.max);
    }
    if (!silent) setSaveStatus("Loaded");
  } catch (error) {
    if (!silent) {
      setFormError(document.getElementById("settingsError"), error);
      setSaveStatus("Load failed", true);
    }
  }
}

async function saveOne(input) {
  if (saving) return;
  const key = input.dataset.setting;
  let value;
  if (input.type === "checkbox") {
    value = input.checked;
  } else if (input.type === "number") {
    if (!input.checkValidity() || input.value === "") {
      input.value = String(current[key] ?? "");
      setFormError(document.getElementById("settingsError"), { code: "invalid_setting_value" });
      return;
    }
    value = Number(input.value);
  } else {
    value = input.value.trim();
    if (!value) {
      input.value = String(current[key] ?? "");
      setFormError(document.getElementById("settingsError"), { code: "invalid_setting_value" });
      return;
    }
  }
  const previous = current[key];
  saving = true;
  input.disabled = true;
  setSaveStatus("Saving…");
  try {
    const data = await api.put("/api/admin/settings", { [key]: value });
    const settings = data.settings || {};
    current = Object.fromEntries(
      Object.entries(settings).map(([entryKey, meta]) => [entryKey, meta.value])
    );
    setFormError(document.getElementById("settingsError"), null);
    setSaveStatus(`Saved ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
    toast("Setting saved and applied.");
    if (key === "whatsapp_enabled") {
      await refreshConnection(true);
    }
  } catch (error) {
    if (input.type === "checkbox") input.checked = Boolean(previous);
    else input.value = String(previous ?? "");
    setFormError(document.getElementById("settingsError"), error);
    setSaveStatus("Save failed", true);
  } finally {
    input.disabled = false;
    saving = false;
  }
}

async function reprocessSources() {
  if (!confirmAction("Reprocess all unapproved sources with the current parser? Active offers will not be touched.")) {
    return;
  }
  const button = document.getElementById("reprocessSourcesButton");
  button.disabled = true;
  setSaveStatus("Reprocessing…");
  try {
    const result = await api.post("/api/admin/reprocess", {});
    toast(`${result.requeued} source${result.requeued === 1 ? "" : "s"} queued for reprocessing.`);
    setSaveStatus("Reprocess queued");
    window.dispatchEvent(new CustomEvent("data-changed", { detail: { reason: "reprocess" } }));
  } catch (error) {
    setFormError(document.getElementById("settingsError"), error);
    setSaveStatus("Reprocess failed", true);
  } finally {
    button.disabled = false;
  }
}

function setSaveStatus(text, isError = false) {
  const node = document.getElementById("settingsSaveStatus");
  if (!node) return;
  node.textContent = text;
  node.style.color = isError ? "var(--danger)" : "";
}

