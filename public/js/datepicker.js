import { el } from "./ui.js";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
];

const CALENDAR_ICON =
  '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';
const CHEVRON_LEFT =
  '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>';
const CHEVRON_RIGHT =
  '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>';

let documentBound = false;
let activePicker = null;

function pad(value) {
  return String(value).padStart(2, "0");
}

function isoFromParts(year, monthIndex, day) {
  return `${year}-${pad(monthIndex + 1)}-${pad(day)}`;
}

function formatDisplay(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ""))) return "";
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

function parseDisplay(value) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(value || "").trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return isoFromParts(year, month - 1, day);
}

function todayIso() {
  const date = new Date();
  return isoFromParts(date.getFullYear(), date.getMonth(), date.getDate());
}

function daysInMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function firstWeekdayMonday(year, monthIndex) {
  return (new Date(year, monthIndex, 1).getDay() + 6) % 7;
}

function bindDocument() {
  if (documentBound) return;
  documentBound = true;
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (activePicker && !activePicker.contains(event.target)) activePicker.close();
    },
    true
  );
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") activePicker?.close();
  });
  window.addEventListener("resize", () => activePicker?.position(), { passive: true });
  window.addEventListener("scroll", () => activePicker?.position(), { passive: true, capture: true });
}

function iconNode(markup, className) {
  const span = el("span", { class: className });
  span.innerHTML = markup;
  return span;
}

export function enhanceDatePicker(input) {
  if (!input || input.dataset.datePickerReady === "true") return null;
  bindDocument();
  input.dataset.datePickerReady = "true";
  input.setAttribute("autocomplete", "off");
  input.setAttribute("inputmode", "none");
  input.setAttribute("maxlength", "10");
  input.readOnly = true;
  if (!input.getAttribute("placeholder")) input.setAttribute("placeholder", "DD/MM/YYYY");

  const wrapper = el("span", { class: "date-picker-field" });
  input.parentNode.insertBefore(wrapper, input);
  wrapper.appendChild(input);

  const trigger = el(
    "button",
    {
      class: "date-picker-trigger",
      type: "button",
      attrs: {
        "aria-label": "Open calendar",
        "aria-haspopup": "dialog",
        "aria-expanded": "false"
      }
    },
    iconNode(CALENDAR_ICON, "date-picker-trigger-icon")
  );
  wrapper.appendChild(trigger);

  const popover = el("div", {
    class: "date-picker-popover",
    attrs: { role: "dialog", "aria-label": "Choose a date" }
  });
  const monthSelect = el("select", { class: "date-picker-select", attrs: { "aria-label": "Month" } });
  const yearSelect = el("select", { class: "date-picker-select", attrs: { "aria-label": "Year" } });
  const header = el(
    "div",
    { class: "date-picker-header" },
    el("button", {
      class: "date-picker-nav",
      type: "button",
      attrs: { "aria-label": "Previous month" }
    }),
    el("div", { class: "date-picker-selects" }, monthSelect, yearSelect),
    el("button", {
      class: "date-picker-nav",
      type: "button",
      attrs: { "aria-label": "Next month" }
    })
  );
  header.children[0].innerHTML = CHEVRON_LEFT;
  header.children[2].innerHTML = CHEVRON_RIGHT;
  const weekdays = el(
    "div",
    { class: "date-picker-weekdays" },
    ...WEEKDAYS.map((day) => el("span", { text: day }))
  );
  const grid = el("div", { class: "date-picker-grid", attrs: { role: "grid" } });
  const footer = el(
    "div",
    { class: "date-picker-footer" },
    el("button", { class: "text-button", type: "button", text: "Today" }),
    el("button", { class: "text-button", type: "button", text: "Clear date" })
  );
  popover.append(header, weekdays, grid, footer);

  let viewYear = new Date().getFullYear();
  let viewMonth = new Date().getMonth();
  let selectedIso = parseDisplay(input.value);
  let rangeAnchor = null;
  let rangePreview = null;

  function findRangeAnchor() {
    const group = input.dataset.dateRange;
    const role = input.dataset.dateRole;
    if (!group || !role) return null;
    const otherRole = role === "from" ? "to" : "from";
    const other = document.querySelector(
      `input[data-date-range="${group}"][data-date-role="${otherRole}"]`
    );
    return other ? parseDisplay(other.value) : null;
  }

  function normalizeView() {
    const focusIso = selectedIso || rangeAnchor;
    if (focusIso) {
      const [year, month] = focusIso.split("-").map(Number);
      viewYear = year;
      viewMonth = month - 1;
    } else {
      const today = new Date();
      viewYear = today.getFullYear();
      viewMonth = today.getMonth();
    }
  }

  function renderSelects() {
    monthSelect.replaceChildren();
    MONTHS.forEach((name, index) => {
      const option = el("option", { value: String(index), text: name });
      if (index === viewMonth) option.selected = true;
      monthSelect.appendChild(option);
    });
    yearSelect.replaceChildren();
    const currentYear = new Date().getFullYear();
    const start = Math.min(currentYear - 10, viewYear - 5);
    const end = Math.max(currentYear + 10, viewYear + 5);
    for (let year = start; year <= end; year += 1) {
      const option = el("option", { value: String(year), text: String(year) });
      if (year === viewYear) option.selected = true;
      yearSelect.appendChild(option);
    }
  }

  function renderGrid() {
    grid.replaceChildren();
    const today = todayIso();
    const offset = firstWeekdayMonday(viewYear, viewMonth);
    for (let blank = 0; blank < offset; blank += 1) {
      grid.appendChild(el("span", { class: "date-picker-blank" }));
    }
    const total = daysInMonth(viewYear, viewMonth);
    for (let day = 1; day <= total; day += 1) {
      const iso = isoFromParts(viewYear, viewMonth, day);
      const button = el("button", {
        class: "date-picker-day",
        type: "button",
        text: String(day),
        attrs: {
          "aria-label": `${day} ${MONTHS[viewMonth]} ${viewYear}`,
          "aria-pressed": iso === selectedIso ? "true" : "false",
          "data-day": iso
        }
      });
      if (iso === today) button.classList.add("is-today");
      if (iso === selectedIso) {
        button.classList.add("is-selected");
        button.dataset.selected = "true";
      }
      button.addEventListener("click", () => select(iso));
      button.addEventListener("mouseenter", () => {
        rangePreview = iso;
        paintRange();
      });
      button.addEventListener("focus", () => {
        rangePreview = iso;
        paintRange();
      });
      grid.appendChild(button);
    }
  }

  function activeRange() {
    if (!rangeAnchor) return null;
    const end = rangePreview || selectedIso;
    if (!end) return { anchor: rangeAnchor, start: rangeAnchor, end: rangeAnchor };
    return rangeAnchor <= end
      ? { anchor: rangeAnchor, start: rangeAnchor, end }
      : { anchor: rangeAnchor, start: end, end: rangeAnchor };
  }

  function paintRange() {
    const range = activeRange();
    const endIso = range ? rangePreview || selectedIso : null;
    for (const button of grid.querySelectorAll(".date-picker-day")) {
      const iso = button.dataset.day;
      const isAnchor = Boolean(range && iso === range.anchor && iso !== selectedIso);
      const inRange = Boolean(range && iso > range.start && iso < range.end);
      const isEnd = Boolean(
        range && endIso && iso === endIso && iso !== range.anchor && iso !== selectedIso
      );
      button.classList.toggle("is-range-anchor", isAnchor);
      button.classList.toggle("is-in-range", inRange);
      button.classList.toggle("is-range-end", isEnd);
    }
  }

  function render() {
    renderSelects();
    renderGrid();
    paintRange();
  }

  function position() {
    if (!popover.isConnected) return;
    const rect = wrapper.getBoundingClientRect();
    const width = Math.min(304, window.innerWidth - 16);
    popover.style.width = `${width}px`;
    let left = rect.left;
    if (left + width > window.innerWidth - 8) left = Math.max(8, rect.right - width);
    let top = rect.bottom + 6;
    const height = popover.offsetHeight;
    if (top + height > window.innerHeight - 8) {
      top = Math.max(8, rect.top - height - 6);
    }
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  function open() {
    if (activePicker && activePicker !== controller) activePicker.close();
    activePicker = controller;
    selectedIso = parseDisplay(input.value);
    rangeAnchor = findRangeAnchor();
    rangePreview = null;
    normalizeView();
    render();
    if (!popover.isConnected) document.body.appendChild(popover);
    trigger.setAttribute("aria-expanded", "true");
    wrapper.classList.add("is-open");
    position();
    const selected = popover.querySelector(".date-picker-day.is-selected");
    const today = popover.querySelector(".date-picker-day.is-today");
    (selected || today || popover.querySelector(".date-picker-day"))?.focus();
    rangePreview = null;
    paintRange();
  }

  function close() {
    rangePreview = null;
    rangeAnchor = null;
    popover.remove();
    trigger.setAttribute("aria-expanded", "false");
    wrapper.classList.remove("is-open");
    if (activePicker === controller) activePicker = null;
  }

  function dispatch() {
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function select(iso) {
    input.value = formatDisplay(iso);
    selectedIso = iso;
    dispatch();
    close();
    input.focus();
  }

  function clear() {
    input.value = "";
    selectedIso = null;
    dispatch();
    close();
    input.focus();
  }

  const controller = {
    contains(target) {
      return wrapper.contains(target) || popover.contains(target);
    },
    close,
    position
  };

  trigger.addEventListener("click", (event) => {
    event.preventDefault();
    if (popover.isConnected) close();
    else open();
  });
  let fieldTap = null;
  const clearFieldTap = () => {
    if (!fieldTap) return;
    window.removeEventListener("pointermove", onFieldPointerMove, true);
    window.removeEventListener("pointerup", onFieldPointerUp, true);
    window.removeEventListener("pointercancel", onFieldPointerCancel, true);
    fieldTap = null;
  };
  const onFieldPointerMove = (event) => {
    if (!fieldTap || event.pointerId !== fieldTap.pointerId) return;
    const limit = fieldTap.pointerType === "mouse" ? 8 : 14;
    if (Math.hypot(event.clientX - fieldTap.x, event.clientY - fieldTap.y) > limit) {
      clearFieldTap();
    }
  };
  const onFieldPointerUp = (event) => {
    if (!fieldTap || event.pointerId !== fieldTap.pointerId) return;
    const elapsed = Date.now() - fieldTap.time;
    clearFieldTap();
    if (elapsed <= 900 && !popover.isConnected) open();
  };
  const onFieldPointerCancel = () => clearFieldTap();
  input.addEventListener("pointerdown", (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    clearFieldTap();
    fieldTap = {
      x: event.clientX,
      y: event.clientY,
      time: Date.now(),
      pointerId: event.pointerId,
      pointerType: event.pointerType
    };
    window.addEventListener("pointermove", onFieldPointerMove, true);
    window.addEventListener("pointerup", onFieldPointerUp, true);
    window.addEventListener("pointercancel", onFieldPointerCancel, true);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || (event.altKey && event.key === "ArrowDown")) {
      event.preventDefault();
      open();
    }
  });
  header.children[0].addEventListener("click", () => {
    viewMonth -= 1;
    if (viewMonth < 0) {
      viewMonth = 11;
      viewYear -= 1;
    }
    rangePreview = null;
    render();
    position();
  });
  header.children[2].addEventListener("click", () => {
    viewMonth += 1;
    if (viewMonth > 11) {
      viewMonth = 0;
      viewYear += 1;
    }
    rangePreview = null;
    render();
    position();
  });
  monthSelect.addEventListener("change", () => {
    viewMonth = Number(monthSelect.value);
    render();
  });
  yearSelect.addEventListener("change", () => {
    viewYear = Number(yearSelect.value);
    render();
  });
  footer.children[0].addEventListener("click", () => {
    const today = new Date();
    viewYear = today.getFullYear();
    viewMonth = today.getMonth();
    render();
  });
  footer.children[1].addEventListener("click", clear);
  grid.addEventListener("mouseleave", () => {
    rangePreview = null;
    paintRange();
  });
  grid.addEventListener("keydown", (event) => {
    const buttons = Array.from(grid.querySelectorAll(".date-picker-day"));
    const index = buttons.indexOf(document.activeElement);
    if (index < 0) return;
    let next = index;
    if (event.key === "ArrowRight") next = index + 1;
    else if (event.key === "ArrowLeft") next = index - 1;
    else if (event.key === "ArrowDown") next = index + 7;
    else if (event.key === "ArrowUp") next = index - 7;
    else return;
    event.preventDefault();
    buttons[Math.max(0, Math.min(buttons.length - 1, next))]?.focus();
  });
  return { input, wrapper };
}

export function initDatePickers(root = document) {
  for (const input of root.querySelectorAll("input[data-date-picker]")) enhanceDatePicker(input);
}
