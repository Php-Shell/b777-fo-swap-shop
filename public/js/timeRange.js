import { el } from "./ui.js";

export function createTimeRangeField({ value = [], label = "Duty times" } = {}) {
  const times = Array.isArray(value) ? value.filter(Boolean).map(String) : [];
  const extras = times.slice(2);
  const from = el("input", {
    type: "time",
    value: times[0] || "",
    attrs: { "aria-label": `${label} check-in` }
  });
  const to = el("input", {
    type: "time",
    value: times[1] || "",
    attrs: { "aria-label": `${label} check-out` }
  });
  const clear = el("button", {
    class: "time-range-clear",
    type: "button",
    text: "×",
    attrs: { "aria-label": "Clear times", title: "Clear times" }
  });
  const node = el(
    "div",
    { class: "time-range-field" },
    el(
      "div",
      { class: "time-range-row" },
      el("label", {}, el("span", { text: "Check-in" }), from),
      el("span", { class: "time-range-sep", text: "→" }),
      el("label", {}, el("span", { text: "Check-out" }), to),
      clear
    ),
    el("p", {
      class: "fine-print",
      text: extras.length
        ? "Extra parsed times are kept unchanged. Clear all to remove them."
        : "Use local duty times. Leave blank if unknown."
    })
  );
  clear.addEventListener("click", () => {
    from.value = "";
    to.value = "";
    from.focus();
  });
  return {
    node,
    getTimes() {
      return [from.value, to.value].filter(Boolean).concat(extras);
    }
  };
}
