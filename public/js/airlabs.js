import { api } from "./api.js";
import { badge, el, errorText, toast } from "./ui.js";

let initialized = false;
let status = null;
let lastResult = null;

export function initAirlabs() {
  if (initialized) return;
  initialized = true;
  document.getElementById("refreshAirlabs")?.addEventListener("click", refreshAirlabs);
  document.getElementById("seedDxb")?.addEventListener("click", () => seed("DXB"));
  document.getElementById("seedDwc")?.addEventListener("click", () => seed("DWC"));
  document.getElementById("airlabsResolve")?.addEventListener("click", runResolve);
  document.getElementById("airlabsLookup")?.addEventListener("click", runLookup);
  for (const id of ["airlabsTripNumber", "airlabsRoute", "airlabsDepartures"]) {
    document.getElementById(id)?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        runResolve();
      }
    });
  }
  refreshAirlabs();
}

export function refreshAirlabs() {
  void loadStatus();
  void loadDuties();
}

async function loadStatus() {
  try {
    const data = await api.get("/api/admin/airlabs/status");
    status = data.status;
    renderStatus();
  } catch (error) {
    setText("airlabsBudgetNote", errorText(error));
  }
}

async function loadDuties() {
  try {
    const data = await api.get("/api/admin/airlabs/duties");
    renderDuties(data.duties || []);
  } catch (error) {
    const box = document.getElementById("airlabsDuties");
    if (box) box.innerHTML = "";
    if (box) box.appendChild(el("p", { class: "fine-print", text: errorText(error) }));
  }
}

function renderStatus() {
  if (!status) return;
  const s = status;
  setText("airlabsRemaining", `${s.remaining} left`);
  setText(
    "airlabsBudgetNote",
    `${s.configured ? "" : "AIRLABS_API_KEY is not configured, so no calls can be made. "}${s.note}`
  );
  const grid = document.getElementById("airlabsUsageGrid");
  if (grid) {
    grid.innerHTML = "";
    const rows = [
      ["Used this month", `${s.used} / ${s.monthlyLimit}`],
      ["Effective cap now", `${s.effectiveCap}`],
      ["Remaining right now", `${s.remaining}`],
      ["Held for after the 15th", `${s.reserved}`],
      ["Remaining this month", `${s.remainingMonth}`],
      ["Month", s.month],
      ["Airline", s.airline]
    ];
    for (const [label, value] of rows) {
      grid.appendChild(
        el("label", {}, label, el("input", { type: "text", value, disabled: true }))
      );
    }
  }
  const departures =
    (s.departures || []).map((row) => `${row.dep_iata} (${row.c})`).join(", ") || "none";
  setText(
    "airlabsCacheInfo",
    `Cached routes: ${s.routeCount} · Departures: ${departures} · Last fetch: ${
      s.lastFetchedAt || "never"
    }`
  );
}

function renderDuties(duties) {
  const box = document.getElementById("airlabsDuties");
  if (!box) return;
  box.innerHTML = "";
  if (!duties.length) {
    box.appendChild(el("p", { class: "fine-print", text: "No active market cards yet." }));
    return;
  }
  for (const duty of duties) {
    const routeText = duty.routeCodes?.length
      ? duty.routeCodes.join("-")
      : duty.route || "";
    const row = el(
      "div",
      { class: "duty-row" },
      el(
        "div",
        { class: "offer-duty" },
        el("span", {
          class: duty.dutyCode ? "duty-code" : "route",
          text: duty.dutyCode || duty.route || "—"
        }),
        el("span", { class: "route", text: routeText })
      ),
      el("div", { text: `${duty.startDate || "?"} → ${duty.endDate || "?"}` }),
      el(
        "button",
        {
          class: "button ghost small",
          type: "button",
          onclick: () => {
            document.getElementById("airlabsTripNumber").value = duty.dutyCode || "";
            document.getElementById("airlabsRoute").value = routeText;
            runResolve();
          }
        },
        "Use"
      )
    );
    box.appendChild(row);
  }
}

async function seed(airport) {
  const message = `Fetch every ${airport} EK route now? This uses 1 API call unless it is already cached.`;
  if (!window.confirm(message)) return;
  const button = document.getElementById(airport === "DXB" ? "seedDxb" : "seedDwc");
  if (button) button.disabled = true;
  try {
    const data = await api.post("/api/admin/airlabs/seed", { airport });
    toast(
      data.cached
        ? `${airport} routes already cached (0 calls).`
        : `${airport} seeded: ${data.stored} routes stored (${data.calls} call).`
    );
    status = data.status;
    renderStatus();
    setText(
      "seedStatus",
      `${airport}: ${data.stored} routes stored${data.cached ? " from cache" : ""}.${
        data.hasMore ? " Result hit the 500-row page limit; more routes exist." : ""
      }`
    );
    await loadDuties();
  } catch (error) {
    handleAirlabsError(error, "airlabsBudgetNote");
  } finally {
    if (button) button.disabled = false;
  }
}

async function runResolve() {
  const tripNumber = document.getElementById("airlabsTripNumber")?.value.trim() || "";
  const route = document.getElementById("airlabsRoute")?.value.trim() || "";
  const departures = document.getElementById("airlabsDepartures")?.value.trim() || "";
  setError("airlabsResolveError", "");
  try {
    const data = await api.post("/api/admin/airlabs/resolve", {
      tripNumber,
      route,
      departureCandidates: departures
        ? departures.split(",").map((code) => code.trim().toUpperCase()).filter(Boolean)
        : undefined
    });
    lastResult = data.result;
    renderResult(lastResult);
  } catch (error) {
    setError("airlabsResolveError", errorText(error));
  }
}

function renderResult(result) {
  const box = document.getElementById("airlabsResolveResult");
  if (!box) return;
  box.innerHTML = "";
  if (!result) return;
  const kindKind =
    result.kind === "augmenting" || result.kind === "deadheading"
      ? "possible"
      : result.verified
        ? "fit"
        : "neutral";
  const statusText = result.ambiguous
    ? "Ambiguous — both a full flight and a prefixed trip match"
    : result.verified
      ? "Verified against cached EK routes"
      : result.heuristic
        ? "Heuristic only — seed the network to verify"
        : "Unknown — no cached route";
  box.appendChild(
    el(
      "div",
      { class: "action-row" },
      badge(result.kind || "unknown", kindKind),
      badge(statusText, result.verified ? "fit" : "neutral"),
      result.flightNumber ? badge(`Flight ${result.flightNumber}`, "neutral") : null,
      result.destination ? badge(`To ${result.destination}`, "neutral") : null
    )
  );
  box.appendChild(
    el("p", {
      class: "fine-print",
      text: `Trip ${result.tripNumber || "—"} · departures ${(result.departureCandidates || []).join(
        ", "
      )} · cached matches ${result.matchedCount}`
    })
  );
  if (result.timing) {
    box.appendChild(
      el("p", {
        text: `${result.timing.depIata} ${result.timing.depTime || "?"} → ${
          result.timing.arrIata
        } ${result.timing.arrTime || "?"} · ${
          result.timing.durationMinutes ?? "?"
        } min · ${(result.timing.days || []).join(", ")}`
      })
    );
  } else {
    box.appendChild(
      el("p", {
        class: "fine-print",
        text: "No cached timing for this trip. Seed the network or fetch this leg below."
      })
    );
  }
  for (const match of result.matches || []) {
    box.appendChild(
      el("p", {
        class: "fine-print",
        text: `${match.kind} flight ${match.flightNumber} · ${match.departure}→${
          match.arrival
        } · ${match.depTime || "?"}–${match.arrTime || "?"} · ${(match.days || []).join(", ")}`
      })
    );
  }
  if (result.tripNumber) {
    const flightInput = document.getElementById("airlabsLookupFlight");
    const depInput = document.getElementById("airlabsLookupDep");
    const arrInput = document.getElementById("airlabsLookupArr");
    if (flightInput) flightInput.value = result.flightNumber || "";
    if (depInput) depInput.value = result.timing?.depIata || (result.departureCandidates || [])[0] || "";
    if (arrInput) arrInput.value = result.destination || "";
  }
}

async function runLookup() {
  const depIata = document.getElementById("airlabsLookupDep")?.value.trim().toUpperCase() || "";
  const arrIata = document.getElementById("airlabsLookupArr")?.value.trim().toUpperCase() || "";
  const flightNumber = document.getElementById("airlabsLookupFlight")?.value.trim() || "";
  setError("airlabsLookupError", "");
  if (!depIata && !arrIata) {
    setError("airlabsLookupError", "Enter a departure or arrival airport first.");
    return;
  }
  const message = `Fetch ${depIata || "?"} → ${arrIata || "?"}${
    flightNumber ? ` flight ${flightNumber}` : ""
  }? This uses 1 API call unless the same query is cached.`;
  if (!window.confirm(message)) return;
  const button = document.getElementById("airlabsLookup");
  if (button) button.disabled = true;
  try {
    const data = await api.post("/api/admin/airlabs/lookup", {
      depIata,
      arrIata,
      flightNumber,
      confirmCalls: true
    });
    toast(
      `Lookup complete: ${data.stored} routes stored (${data.calls} call${
        data.calls === 1 ? "" : "s"
      }).`
    );
    status = data.status;
    renderStatus();
    setText(
      "airlabsLookupStatus",
      `${data.routes?.length || 0} rows · ${data.cached ? "served from cache" : "1 call used"}.`
    );
    await loadDuties();
  } catch (error) {
    handleAirlabsError(error, "airlabsLookupError");
  } finally {
    if (button) button.disabled = false;
  }
}

function handleAirlabsError(error, targetId) {
  const code = error?.payload?.error;
  if (code === "budget") {
    setError(targetId, "Monthly call budget reached. No call was made.");
    return;
  }
  if (code === "no_api_key") {
    setError(targetId, "AIRLABS_API_KEY is not configured on the server.");
    return;
  }
  setError(targetId, errorText(error));
}

function setText(id, text) {
  const node = document.getElementById(id);
  if (node) node.textContent = text;
}

function setError(id, text) {
  const node = document.getElementById(id);
  if (node) node.textContent = text || "";
}
