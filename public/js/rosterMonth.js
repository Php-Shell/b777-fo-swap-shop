function dubaiParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dubai",
    year: "numeric",
    month: "2-digit"
  }).formatToParts(date);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  return { year, month };
}

function monthKey({ year, month }) {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function labelFor(key) {
  const [year, month] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function nextMonth(year, month) {
  const date = new Date(Date.UTC(year, month, 1));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
}

export function rosterMonthOptions() {
  const current = dubaiParts();
  const next = nextMonth(current.year, current.month);
  return [
    { value: "auto", label: "Detect from the screenshot" },
    { value: monthKey(current), label: labelFor(monthKey(current)) },
    { value: monthKey(next), label: labelFor(monthKey(next)) }
  ];
}

export function initRosterMonthSelects() {
  const options = rosterMonthOptions();
  for (const id of ["onboardingRosterMonth", "personalRosterMonth"]) {
    const select = document.getElementById(id);
    if (!select) continue;
    const currentValue = select.value || "auto";
    select.replaceChildren(
      ...options.map((option) => {
        const node = document.createElement("option");
        node.value = option.value;
        node.textContent = option.label;
        return node;
      })
    );
    select.value = options.some((option) => option.value === currentValue)
      ? currentValue
      : "auto";
  }
}
