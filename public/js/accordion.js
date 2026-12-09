const ANIMATION_MS = 640;

const CHEVRON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

export function setupAccordion({ root, toggle, body, inner, open = true, animate = true }) {
  if (!root || !toggle || !body) return null;
  let isOpen = Boolean(open);
  let timer = null;

  const setState = (next) => {
    isOpen = next;
    root.classList.toggle("is-open", isOpen);
    toggle.setAttribute("aria-expanded", isOpen ? "true" : "false");
    toggle.setAttribute("aria-label", isOpen ? "Collapse section" : "Expand section");
  };

  const apply = (next, withAnimation) => {
    if (next === isOpen && withAnimation) return;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!withAnimation) {
      setState(next);
      body.style.height = next ? "auto" : "0px";
      return;
    }
    const startHeight = body.getBoundingClientRect().height;
    body.style.height = `${startHeight}px`;
    void body.offsetHeight;
    setState(next);
    if (next) {
      const target = inner ? inner.scrollHeight : body.scrollHeight;
      body.style.height = `${target}px`;
      timer = setTimeout(() => {
        timer = null;
        if (isOpen) body.style.height = "auto";
      }, ANIMATION_MS + 40);
    } else {
      body.style.height = "0px";
    }
  };

  const onActivate = () => apply(!isOpen, true);

  const onToggleClick = (event) => {
    const interactive = event.target.closest("button, a, input, select, textarea, label");
    if (interactive && interactive !== toggle) return;
    event.preventDefault();
    onActivate();
  };

  const onToggleKeyDown = (event) => {
    if (event.currentTarget !== toggle) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onActivate();
  };

  toggle.addEventListener("click", onToggleClick);
  if (toggle.tagName !== "BUTTON") {
    if (!toggle.hasAttribute("role")) toggle.setAttribute("role", "button");
    if (!toggle.hasAttribute("tabindex")) toggle.tabIndex = 0;
    toggle.addEventListener("keydown", onToggleKeyDown);
  }

  apply(isOpen, false);
  return {
    setOpen: (next, { animate: withAnimation = true } = {}) => apply(next, withAnimation),
    get open() {
      return isOpen;
    }
  };
}

function buildHeadingChevron() {
  const chevron = document.createElement("span");
  chevron.className = "chevron accordion-chevron";
  chevron.setAttribute("aria-hidden", "true");
  chevron.innerHTML = CHEVRON;
  return chevron;
}

export function makeCardAccordion(card, heading, { chevronTarget, open = true, animate = false } = {}) {
  if (!card || !heading || card.dataset.accordionReady) return;
  card.dataset.accordionReady = "1";
  heading.classList.add("accordion-heading");
  if (!heading.classList.contains("section-heading") && !heading.classList.contains("roster-head")) {
    heading.classList.add("accordion-heading-inline");
  }
  if (heading.tagName !== "BUTTON") {
    heading.setAttribute("role", "button");
    heading.tabIndex = 0;
  }
  const target = chevronTarget || heading;
  target.appendChild(buildHeadingChevron());
  const body = document.createElement("div");
  body.className = "accordion-body";
  const inner = document.createElement("div");
  inner.className = "accordion-inner";
  body.appendChild(inner);
  while (heading.nextSibling) inner.appendChild(heading.nextSibling);
  card.appendChild(body);
  setupAccordion({ root: card, toggle: heading, body, inner, open, animate });
}

export function initSectionAccordions(selector) {
  for (const section of document.querySelectorAll(selector)) {
    if (section.dataset.accordionReady) continue;
    const heading =
      section.querySelector(":scope > .section-heading") || section.querySelector(":scope > h3");
    if (!heading) continue;
    makeCardAccordion(section, heading, { open: true, animate: false });
  }
}
