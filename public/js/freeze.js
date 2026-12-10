import { clear, el } from "./ui.js";

const SNOWFLAKE_ONE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v20M3.34 7l17.32 10M3.34 17L20.66 7"/><path d="M12 4.2 9.9 2.1M12 4.2l2.1-2.1M12 19.8l-2.1 2.1M12 19.8l2.1 2.1M5.1 9.2 2.1 8.4M5.1 9.2l-.8 3M18.9 14.8l3 .8M18.9 14.8l.8-3M5.1 14.8l-3 .8M5.1 14.8l.8 3M18.9 9.2l3-.8M18.9 9.2l-.8-3"/></svg>`;
const SNOWFLAKE_TWO = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v20M2 12h20M4.9 4.9l14.2 14.2M19.1 4.9 4.9 19.1"/><circle cx="12" cy="12" r="2.1"/></svg>`;
const SNOWFLAKE_THREE = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="2.5" r="1.35"/><circle cx="12" cy="21.5" r="1.35"/><circle cx="3.5" cy="7" r="1.35"/><circle cx="20.5" cy="7" r="1.35"/><circle cx="3.5" cy="17" r="1.35"/><circle cx="20.5" cy="17" r="1.35"/><path d="M12 4.5v15M4.9 8.1l14.2 7.8M19.1 8.1 4.9 15.9" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" fill="none"/></svg>`;

function snowflake(markup, index) {
  const span = el("span", { class: `freeze-flake freeze-flake-${index}` });
  span.innerHTML = markup;
  return span;
}

function monthLabel(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(Date.UTC(year, monthNumber - 1, 1)));
}

function dubaiDateTime(iso) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Dubai",
    timeZoneName: "short"
  }).format(new Date(iso));
}

function pill(text, className) {
  return el("span", { class: className || "freeze-status-pill", text });
}

export function renderFreezeCard(container, status, { preview = false } = {}) {
  if (!container) return;
  if (!status || (!preview && !status.active)) {
    clear(container);
    container.hidden = true;
    container.dataset.freezeKey = "";
    return;
  }
  const key = JSON.stringify({
    preview,
    active: status.active,
    month: status.month,
    startAt: status.startAt,
    nextStartAt: status.nextStartAt,
    publication: status.publication?.detectedAt || null,
    detector: preview && status.detector
      ? [status.detector.total, status.detector.maxBucket, status.detector.activeBuckets]
      : null
  });
  if (container.dataset.freezeKey === key) return;
  container.dataset.freezeKey = key;
  container.hidden = false;
  clear(container);

  const active = Boolean(status.active);
  const publication = status.publication;
  const month = status.month ? monthLabel(status.month) : "this month";
  const startLabel = dubaiDateTime(status.startAt);
  const nextStartLabel = dubaiDateTime(status.nextStartAt);
  const detectedLabel = publication ? dubaiDateTime(publication.detectedAt) : "";

  let title = "Roster freeze is in effect";
  let copy =
    "Only duties that are exactly identical in days can be swapped. Different dates or routes are on hold until the new roster is published.";
  let metaA = `Started ${startLabel}`;
  let metaB = "";

  if (!active && publication) {
    title = "Roster publication detected";
    copy = `The ${month} freeze is cleared. Normal swaps can resume, and this warning is hidden from the Market.`;
    metaA = `Detected ${detectedLabel}`;
    metaB = `${publication.messageCount} messages in the detector window`;
  } else if (!active) {
    title = "Roster freeze is in effect";
    copy =
      "From 7 [month] 12:00 Dubai until the roster is published, only duties that are exactly identical in days can be swapped.".replace(
        "[month]",
        month
      );
    metaA = `Starts ${nextStartLabel}`;
    metaB = "Only identical days can be swapped";
  }

  const detector = status.detector;
  const detectorLine = detector
    ? `Detector: ${detector.total} messages in the last ${detector.lookbackHours}h · max ${detector.maxBucket} per 15m · ${detector.activeBuckets} window${detector.activeBuckets === 1 ? "" : "s"} above ${detector.thresholds.messagesPerWindow}.`
    : "";

  const card = el(
    "section",
    {
      class: `freeze-card${preview ? " freeze-card--preview" : ""}`,
      attrs: {
        role: "status",
        "aria-live": "polite",
        "aria-label": title
      }
    },
    el("span", { class: "freeze-sheen", attrs: { "aria-hidden": "true" } }),
    el(
      "div",
      { class: "freeze-flakes", attrs: { "aria-hidden": "true" } },
      snowflake(SNOWFLAKE_ONE, 1),
      snowflake(SNOWFLAKE_TWO, 2),
      snowflake(SNOWFLAKE_THREE, 3)
    ),
    el(
      "div",
      { class: "freeze-content" },
      el(
        "div",
        { class: "freeze-kicker" },
        pill(preview ? "Preview" : "Freeze period", "freeze-badge"),
        pill(active ? "Active now" : publication ? "Cleared" : "Upcoming", "freeze-status-pill")
      ),
      el("h3", { class: "freeze-title", text: title }),
      !active && publication
        ? el("p", { class: "freeze-copy", text: copy })
        : el(
            "p",
            { class: "freeze-copy" },
            "Only duties that are ",
            el("strong", { text: "exactly identical in days" }),
            " can be swapped. Different dates or routes are on hold until the roster is published."
          ),
      el(
        "div",
        { class: "freeze-meta" },
        el("span", { text: metaA }),
        metaB ? el("span", { text: metaB }) : null
      ),
      preview && detectorLine
        ? el("p", { class: "freeze-detector", text: detectorLine })
        : null,
      preview
        ? el("p", {
            class: "freeze-preview-note",
            text: active
              ? "This is the live Market warning."
              : publication
                ? "Preview only. The Market card is hidden because the freeze is cleared."
                : "Preview only. The Market card stays hidden until the freeze is active."
          })
        : null
    )
  );
  card.title = status.rule || "";
  container.appendChild(card);
}
