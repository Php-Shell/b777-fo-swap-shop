const CHEVRON =
  '<svg class="compact-dd-chevron" aria-hidden="true" viewBox="0 0 12 12"><path d="M3 4.75 6 7.75 9 4.75" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CHECK =
  '<svg class="compact-dd-check-icon" aria-hidden="true" viewBox="0 0 14 14"><path d="M3 7.4 5.8 10.2 11 4.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const ALIGNMENTS = new Set(["left", "center", "right"]);

export function createDropdown({ root, items, value = "", align = "left", onChange } = {}) {
  if (!root || !Array.isArray(items) || !items.length) return null;
  const trigger = root.querySelector(".compact-dd-trigger");
  if (!trigger) return null;
  let text = root.querySelector(".compact-dd-text");
  if (!text) {
    text = document.createElement("span");
    text.className = "compact-dd-text";
    trigger.prepend(text);
  }
  if (!trigger.querySelector(".compact-dd-chevron")) trigger.insertAdjacentHTML("beforeend", CHEVRON);

  const alignment = ALIGNMENTS.has(align) ? align : "left";
  const uid = `dd-${Math.random().toString(36).slice(2, 9)}`;
  let current = value;
  let open = false;
  let activeIndex = -1;

  const popover = document.createElement("div");
  popover.className = `compact-dd-popover align-${alignment}`;
  const panel = document.createElement("div");
  panel.className = "compact-dd-panel";
  const list = document.createElement("ul");
  list.className = "compact-dd-list";
  list.id = `${uid}-list`;
  list.setAttribute("role", "listbox");
  list.tabIndex = -1;
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-controls", list.id);

  const optionEls = items.map((item, index) => {
    const option = document.createElement("li");
    option.className = "compact-dd-option";
    option.id = `${uid}-opt-${index}`;
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", "false");
    const label = document.createElement("span");
    label.className = "compact-dd-option-label";
    label.textContent = item.label;
    const check = document.createElement("span");
    check.className = "compact-dd-check";
    check.innerHTML = CHECK;
    option.append(label, check);
    option.addEventListener("pointermove", () => {
      if (open) setActive(index);
    });
    option.addEventListener("click", () => selectIndex(index));
    list.appendChild(option);
    return option;
  });

  panel.appendChild(list);
  popover.appendChild(panel);
  document.body.appendChild(popover);

  function findIndex(next) {
    return items.findIndex((item) => item.value === next);
  }

  function setActive(index) {
    activeIndex = index;
    optionEls.forEach((option, i) => option.classList.toggle("is-active", i === index));
    if (index >= 0) list.setAttribute("aria-activedescendant", optionEls[index].id);
    else list.removeAttribute("aria-activedescendant");
  }

  function setValue(next) {
    current = next;
    const index = findIndex(next);
    optionEls.forEach((option, i) => {
      const selected = i === index;
      option.classList.toggle("is-selected", selected);
      option.setAttribute("aria-selected", selected ? "true" : "false");
    });
    const item = items[index >= 0 ? index : 0];
    text.textContent = item ? item.label : "";
    if (open) setActive(index >= 0 ? index : 0);
    return current;
  }

  function positionMenu() {
    const triggerRect = trigger.getBoundingClientRect();
    const margin = 8;
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    let left;
    if (alignment === "right") left = triggerRect.right - width;
    else if (alignment === "center") left = triggerRect.left + triggerRect.width / 2 - width / 2;
    else left = triggerRect.left;
    left = Math.min(Math.max(margin, left), Math.max(margin, window.innerWidth - width - margin));
    let top = triggerRect.bottom + 6;
    if (top + height > window.innerHeight - margin) {
      const above = triggerRect.top - height - 6;
      top = above >= margin ? above : Math.max(margin, window.innerHeight - height - margin);
    }
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  function openMenu(startIndex) {
    if (open) return;
    open = true;
    const selected = findIndex(current);
    const index = Number.isInteger(startIndex)
      ? startIndex
      : selected >= 0
        ? selected
        : 0;
    setActive(index);
    positionMenu();
    popover.classList.add("is-open");
    trigger.setAttribute("aria-expanded", "true");
    list.focus({ preventScroll: true });
    optionEls[index]?.scrollIntoView({ block: "nearest" });
  }

  function closeMenu({ focus = true } = {}) {
    if (!open) return;
    open = false;
    popover.classList.remove("is-open");
    trigger.setAttribute("aria-expanded", "false");
    setActive(-1);
    if (focus) trigger.focus({ preventScroll: true });
  }

  function selectIndex(index) {
    const item = items[index];
    if (!item) return;
    setValue(item.value);
    closeMenu();
    onChange?.(item.value);
  }

  function move(from, dir) {
    const total = items.length;
    if (!total) return -1;
    const base = from < 0 ? (dir === 1 ? -1 : 0) : from;
    return (base + dir + total) % total;
  }

  function onTriggerClick(event) {
    event.preventDefault();
    if (open) closeMenu();
    else openMenu();
  }

  function onTriggerKeyDown(event) {
    if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openMenu();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      openMenu(items.length - 1);
    }
  }

  function onListKeyDown(event) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive(move(activeIndex, event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setActive(event.key === "Home" ? 0 : items.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (activeIndex >= 0) selectIndex(activeIndex);
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
    } else if (event.key === "Tab") {
      closeMenu({ focus: false });
    } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const query = event.key.toLowerCase();
      const start = activeIndex < 0 ? 0 : activeIndex + 1;
      for (let k = 0; k < items.length; k++) {
        const i = (start + k) % items.length;
        if (items[i].label.toLowerCase().startsWith(query)) {
          setActive(i);
          break;
        }
      }
    }
  }

  function onDocumentPointerDown(event) {
    if (!open) return;
    if (root.contains(event.target) || popover.contains(event.target)) return;
    closeMenu({ focus: false });
  }

  function onWindowBlur() {
    closeMenu({ focus: false });
  }

  function onViewportChange() {
    if (open) positionMenu();
  }

  trigger.addEventListener("click", onTriggerClick);
  trigger.addEventListener("keydown", onTriggerKeyDown);
  list.addEventListener("keydown", onListKeyDown);
  document.addEventListener("pointerdown", onDocumentPointerDown, true);
  window.addEventListener("blur", onWindowBlur);
  window.addEventListener("scroll", onViewportChange, { passive: true, capture: true });
  window.addEventListener("resize", onViewportChange);

  setValue(value);

  return {
    setValue: (next) => setValue(next),
    getValue: () => current,
    close: () => closeMenu({ focus: false }),
    destroy() {
      trigger.removeEventListener("click", onTriggerClick);
      trigger.removeEventListener("keydown", onTriggerKeyDown);
      list.removeEventListener("keydown", onListKeyDown);
      document.removeEventListener("pointerdown", onDocumentPointerDown, true);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("scroll", onViewportChange, true);
      window.removeEventListener("resize", onViewportChange);
      popover.remove();
    }
  };
}
