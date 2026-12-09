import { api } from "./api.js";
import { badge, el, errorText, formatDateRange, toast } from "./ui.js";

let initialized = false;
let status = null;
let lastResult = null;

export function initAirlabs() {
  if (initialized) return;
  initialized = true;
  document.getElementById("refreshAirlabs")?.addEventListener("click", refreshAirlabs);
  document.getElementById("seedDxb")?.addEventListener("click", () => seed("DXB"));
  document.getElementById("seedDwc")?.addEventListener("click", () => seed("DWC"));
  document.getElementById("seedDxbAll")?.addEventListener("click", () => seed("DXB", { pages: 8 }));
  document.getElementById("seedDwcAll")?.addEventListener("click", () => seed("DWC", { pages: 8 }));
  document.getElementById("airlabsRefreshMonth")?.addEventListener("click", refreshMonth);
  document.getElementById("airlabsResolve")?.addEventListener("click", runResolve);
  document.getElementById("airlabsFindFlights")?.addEventListener("click", runFindFlights);
  document.getElementById("airlabsLookup")?.addEventListener("click", runLookup);
  for (const id of ["airlabsTripNumber", "airlabsRoute", "airlabsDepartures"]) {
    document.getElementById(id)?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        runResolve();
      }
    });
  }
  document.getElementById("airlabsStartDate")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      runFindFlights();
    }
  });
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
    `Cached routes: ${s.routeCount} · Scheduled dates: ${s.scheduledDates || 0} · Departures: ${departures} · Last fetch: ${
      s.lastFetchedAt || "never"
    }`
  );
  const refreshButton = document.getElementById("airlabsRefreshMonth");
  if (refreshButton) {
    refreshButton.textContent = `Refresh all routes for ${s.nextMonthLabel || "next month"}`;
    refreshButton.disabled = !s.configured;
  }
  renderSeeds(s);
}

function renderSeeds(statusData) {
  const box = document.getElementById("airlabsSeedState");
  if (!box) return;
  box.innerHTML = "";
  const byAirport = new Map((statusData.seeds || []).map((seed) => [seed.airport, seed]));
  const cachedByDep = new Map((statusData.departures || []).map((row) => [row.dep_iata, row.c]));
  for (const airport of ["DXB", "DWC"]) {
    const seed = byAirport.get(airport);
    const cached = cachedByDep.get(airport) || 0;
    let label;
    if (seed && !seed.hasMore) label = `${airport}: complete · ${cached} routes cached`;
    else if (seed) label = `${airport}: ${cached} cached · more pages remain`;
    else if (cached) label = `${airport}: ${cached} cached · first page loaded, continue to fetch more`;
    else label = `${airport}: not loaded`;
    box.appendChild(el("p", { class: "fine-print", text: label }));
    const button = document.getElementById(airport === "DXB" ? "seedDxb" : "seedDwc");
    if (!button) continue;
    if (seed && !seed.hasMore) {
      button.textContent = `${airport}: complete`;
      button.disabled = true;
    } else if (seed || cached) {
      button.textContent = `Continue ${airport} (next page, 1 call)`;
      button.disabled = false;
    } else {
      button.textContent = `Load EK routes from ${airport} (1 call)`;
      button.disabled = false;
    }
    const allButton = document.getElementById(airport === "DXB" ? "seedDxbAll" : "seedDwcAll");
    if (allButton) {
      const available = (seed && seed.hasMore) || (!seed && cached > 0);
      allButton.hidden = !available;
    }
  }
}

function routeCodesForDuty(duty) {
  if (duty.routeCodes?.length) return duty.routeCodes;
  return String(duty.route || "")
    .toUpperCase()
    .match(/\b[A-Z]{3}\b/g) || [];
}

function renderDuties(duties) {
  const box = document.getElementById("airlabsDuties");
  if (!box) return;
  box.innerHTML = "";
  const countNode = document.getElementById("airlabsMissingCount");
  if (countNode) countNode.textContent = String(duties.length);
  if (!duties.length) {
    box.appendChild(
      el("p", {
        class: "fine-print",
        text: "No active cards are missing a flight number right now."
      })
    );
    return;
  }
  for (const duty of duties) {
    const codes = routeCodesForDuty(duty);
    const routeText = codes.length ? codes.join(" → ") : duty.route || "—";
    const dateText =
      duty.flightDate && duty.flightDate !== duty.startDate
        ? `Flight ${formatDateRange(duty.flightDate, duty.flightDate)} · Trip ${formatDateRange(
            duty.startDate,
            duty.endDate
          )}`
        : formatDateRange(duty.startDate, duty.endDate);
    const card = el(
      "div",
      { class: "airlabs-missing-card" },
      el(
        "div",
        { class: "airlabs-missing-head" },
        el("strong", { class: "airlabs-missing-route", text: routeText }),
        el("span", {
          class: "fine-print",
          text: `${dateText}${duty.category ? ` · ${duty.category}` : ""}`
        })
      ),
      el("p", {
        class: "fine-print",
        text: `Staff: ${duty.staffNumber || "not shown"}${
          duty.times?.length ? ` · Posted times: ${duty.times.join(", ")}` : ""
        }`
      })
    );
    const flightInput = el("input", {
      type: "text",
      inputmode: "numeric",
      maxlength: "8",
      placeholder: "Flight / trip number",
      value: duty.dutyCode || "",
      attrs: { "aria-label": "Flight or trip number" }
    });
    const depInput = el("input", {
      type: "text",
      maxlength: "5",
      placeholder: "Dep HH:MM",
      value: duty.times?.[0] || "",
      attrs: { "aria-label": "Departure time HH:MM" }
    });
    const arrInput = el("input", {
      type: "text",
      maxlength: "5",
      placeholder: "Arr HH:MM",
      value: duty.times?.[1] || "",
      attrs: { "aria-label": "Arrival time HH:MM" }
    });
    const error = el("p", { class: "form-error", attrs: { role: "alert" } });
    const form = el(
      "form",
      { class: "airlabs-missing-edit" },
      flightInput,
      depInput,
      arrInput,
      el("button", { class: "button primary small", type: "submit" }, "Save"),
      error
    );
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const dutyCode = flightInput.value.trim();
      if (!dutyCode) {
        error.textContent = "Enter the flight or trip number.";
        return;
      }
      const times = [depInput.value.trim(), arrInput.value.trim()].filter(Boolean);
      const body = { dutyCode };
      if (times.length) body.times = times;
      const button = form.querySelector("button[type='submit']");
      if (button) button.disabled = true;
      try {
        await api.put(`/api/admin/offers/${duty.offerId}`, body);
        toast(`Saved ${dutyCode} for ${routeText}.`);
        await loadDuties();
        await loadStatus();
      } catch (submitError) {
        error.textContent = errorText(submitError);
      } finally {
        if (button) button.disabled = false;
      }
    });
    card.appendChild(form);
    box.appendChild(card);
  }
}

async function seed(airport, { pages = 1 } = {}) {
  const message =
    pages > 1
      ? `Fetch up to ${pages} more ${airport} pages? Each page is 1 API call unless cached — at most ${pages} calls.`
      : `Fetch the next ${airport} page now? This uses 1 API call unless that page is already cached.`;
  if (!window.confirm(message)) return;
  const button = document.getElementById(
    pages > 1 ? (airport === "DXB" ? "seedDxbAll" : "seedDwcAll") : airport === "DXB" ? "seedDxb" : "seedDwc"
  );
  if (button) button.disabled = true;
  try {
    const data = await api.post("/api/admin/airlabs/seed", { airport, pages });
    if (data.complete) {
      toast(`${airport} routes are already fully cached.`);
    } else if (data.calls === 0) {
      toast(`${airport}: page served from cache (0 calls).`);
    } else {
      toast(
        `${airport}: ${data.rows} rows fetched (${data.calls} call${data.calls === 1 ? "" : "s"}); ${data.totalRows} routes cached.`
      );
    }
    status = data.status;
    renderStatus();
    setText(
      "seedStatus",
      data.complete
        ? `${airport}: complete · ${data.totalRows} routes cached.`
        : `${airport}: ${data.totalRows} routes cached.${
            data.hasMore
              ? " More pages remain — the API returns up to 50 rows per call. Continue when ready (1 call)."
              : " Complete."
          }`
    );
    await loadDuties();
  } catch (error) {
    handleAirlabsError(error, "seedStatus");
  } finally {
    if (button) button.disabled = false;
    renderStatus();
  }
}

async function refreshMonth() {
  if (!status) await loadStatus();
  const label = status?.nextMonthLabel || "next month";
  const message = `Refetch every EK route for ${label} and rebuild its date cache?\n\nThis forces all DXB/DWC pages (about 9–12 API calls) and prunes past dates.`;
  if (!window.confirm(message)) return;
  const button = document.getElementById("airlabsRefreshMonth");
  if (button) {
    button.disabled = true;
    button.textContent = `Refreshing ${label}…`;
  }
  setText("airlabsRefreshNote", `Refreshing ${label}…`);
  try {
    const data = await api.post("/api/admin/airlabs/refresh-month", {});
    const result = data.result;
    status = result.status;
    renderStatus();
    toast(
      `${result.monthLabel} refreshed: ${result.calls} call${result.calls === 1 ? "" : "s"}.`
    );
    setText(
      "seedStatus",
      `${result.monthLabel}: ${(result.airports || [])
        .map(
          (entry) =>
            `${entry.airport} ${entry.dates || 0} dates (${entry.calls || 0} call${
              entry.calls === 1 ? "" : "s"
            })`
        )
        .join(" · ")}`
    );
    setText(
      "airlabsRefreshNote",
      `${result.monthLabel} date cache rebuilt. Past dates pruned.`
    );
    await loadDuties();
  } catch (error) {
    handleAirlabsError(error, "seedStatus");
  } finally {
    renderStatus();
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

async function runFindFlights() {
  const tripNumber = document.getElementById("airlabsTripNumber")?.value.trim() || "";
  const route = document.getElementById("airlabsRoute")?.value.trim() || "";
  const startDate = document.getElementById("airlabsStartDate")?.value.trim() || "";
  const departures = document.getElementById("airlabsDepartures")?.value.trim() || "";
  setError("airlabsResolveError", "");
  try {
    const data = await api.post("/api/admin/airlabs/candidates", {
      tripNumber,
      route,
      startDate,
      departureCandidates: departures
        ? departures.split(",").map((code) => code.trim().toUpperCase()).filter(Boolean)
        : undefined
    });
    renderCandidates(data.result);
  } catch (error) {
    setError("airlabsResolveError", errorText(error));
  }
}

function candidateRow(candidate, extraBadge) {
  const days = Array.isArray(candidate.days) ? candidate.days.join(", ") : "";
  return el(
    "div",
    { class: "duty-row" },
    el(
      "div",
      { class: "offer-duty" },
      el("span", {
        class: "duty-code",
        text: candidate.flightIata || candidate.flightNumber || "—"
      }),
      el("span", {
        class: "route",
        text: `${candidate.depIata || "?"} → ${candidate.arrIata || "?"}`
      })
    ),
    el("div", {
      text: `${candidate.depTime || "?"}–${candidate.arrTime || "?"} · ${
        candidate.durationMinutes ?? "?"
      } min${days ? ` · ${days}` : ""}${
        candidate.aircraft ? ` · ${candidate.aircraft}` : ""
      }`
    }),
    extraBadge || null
  );
}

function rememberLookupTarget(candidate) {
  if (!candidate) return;
  const depInput = document.getElementById("airlabsLookupDep");
  const arrInput = document.getElementById("airlabsLookupArr");
  const flightInput = document.getElementById("airlabsLookupFlight");
  if (depInput) depInput.value = candidate.depIata || "";
  if (arrInput) arrInput.value = candidate.arrIata || "";
  if (flightInput) flightInput.value = candidate.flightNumber || "";
}

function renderCandidates(result) {
  const box = document.getElementById("airlabsCandidates");
  if (!box) return;
  box.innerHTML = "";
  if (!result || !result.destination) {
    box.appendChild(
      el("p", { class: "fine-print", text: "Enter a route such as MLE or CKY-DSS." })
    );
    return;
  }
  box.appendChild(
    el(
      "div",
      { class: "action-row" },
      badge(`To ${result.destination}`, "neutral"),
      badge(
        result.weekday ? `Departs ${result.weekday.toUpperCase()}` : "No start date",
        result.weekday ? "neutral" : "possible"
      ),
      badge(`From ${(result.departureCandidates || []).join("/")}`, "neutral"),
      result.classification
        ? badge(
            `${result.classification.kind}${
              result.classification.verified ? " · API-verified" : " · rule only"
            }`,
            result.classification.verified ? "fit" : "possible"
          )
        : null
    )
  );

  if (result.candidates?.length) {
    box.appendChild(
      el("p", {
        class: "fine-print",
        text:
          result.matchedBy === "flight-number"
            ? "Exact flight matched from the trip number and verified on the route."
            : result.matchedBy === "flight-number-missing"
              ? `Flight ${result.providedFlight} is not on this route; these are the flights that operate it.`
              : "Flights inferred from destination and departure weekday."
      })
    );
    for (const candidate of result.candidates) {
      box.appendChild(
        candidateRow(
          candidate,
          result.matchedBy === "flight-number" ? badge("Exact", "fit") : badge("Possible", "possible")
        )
      );
    }
    if (result.note) box.appendChild(el("p", { class: "fine-print", text: result.note }));
    rememberLookupTarget(result.candidates[0]);
  } else if (result.exactFlight) {
    box.appendChild(
      el("p", {
        class: "fine-print",
        text: `Flight ${result.providedFlight} operates on ${(result.exactFlight.days || []).join(
          ", "
        ) || "unknown days"}, not ${result.weekday}.`
      })
    );
    box.appendChild(candidateRow(result.exactFlight, badge("Not on this weekday", "possible")));
    rememberLookupTarget(result.exactFlight);
  } else if (result.routeCandidates?.length) {
    box.appendChild(
      el("p", {
        class: "fine-print",
        text: `No cached flight departs on ${result.weekday}; this route operates on:`
      })
    );
    for (const candidate of result.routeCandidates.slice(0, 8)) {
      box.appendChild(candidateRow(candidate, null));
    }
  } else {
    box.appendChild(
      el("p", {
        class: "fine-print",
        text: `No cached EK flights from ${(result.departureCandidates || []).join(
          "/"
        )} to ${result.destination}. Seed more routes or fetch this leg.`
      })
    );
    rememberLookupTarget({
      depIata: (result.departureCandidates || [])[0] || "",
      arrIata: result.destination,
      flightNumber: ""
    });
  }

  if (result.nextLeg) {
    if (result.nextLeg.cached?.length) {
      box.appendChild(
        el("p", {
          class: "fine-print",
          text: `Next leg ${result.nextLeg.depIata} → ${result.nextLeg.arrIata}:`
        })
      );
      for (const candidate of result.nextLeg.cached) {
        box.appendChild(candidateRow(candidate, null));
      }
    } else {
      box.appendChild(
        el("p", {
          class: "fine-print",
          text: `Next leg ${result.nextLeg.depIata} → ${result.nextLeg.arrIata} is not cached. Use “Fetch this leg” (1 call).`
        })
      );
      rememberLookupTarget({
        depIata: result.nextLeg.depIata,
        arrIata: result.nextLeg.arrIata,
        flightNumber: ""
      });
    }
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
      `${data.routes?.length || 0} rows · ${data.cached ? "served from cache (0 calls)" : `${data.calls} call used`}.`
    );
    renderLookupResults(data.routes || []);
    await loadDuties();
  } catch (error) {
    handleAirlabsError(error, "airlabsLookupError");
  } finally {
    if (button) button.disabled = false;
  }
}

function renderLookupResults(routes) {
  const box = document.getElementById("airlabsLookupResults");
  if (!box) return;
  box.innerHTML = "";
  if (!routes.length) {
    box.appendChild(
      el("p", { class: "fine-print", text: "No routes returned for those filters." })
    );
    return;
  }
  for (const route of routes) {
    const days = Array.isArray(route.days) ? route.days.join(", ") : "";
    box.appendChild(
      el(
        "div",
        { class: "duty-row" },
        el(
          "div",
          { class: "offer-duty" },
          el("span", {
            class: "duty-code",
            text: route.flight_iata || route.flight_number || "—"
          }),
          el("span", {
            class: "route",
            text: `${route.dep_iata || "?"} → ${route.arr_iata || "?"}`
          })
        ),
        el("div", {
          text: `${route.dep_time || "?"}–${route.arr_time || "?"} · ${
            route.duration ?? "?"
          } min${days ? ` · ${days}` : ""}${route.aircraft_icao ? ` · ${route.aircraft_icao}` : ""}`
        })
      )
    );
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
