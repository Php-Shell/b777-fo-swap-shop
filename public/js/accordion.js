const ANIMATION_MS = 640;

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

  toggle.addEventListener("click", (event) => {
    event.preventDefault();
    apply(!isOpen, true);
  });

  apply(isOpen, false);
  return {
    setOpen: (next, { animate: withAnimation = true } = {}) => apply(next, withAnimation),
    get open() {
      return isOpen;
    }
  };
}

export function initSectionAccordions(selector) {
  for (const section of document.querySelectorAll(selector)) {
    if (section.dataset.accordionReady) continue;
    const heading = section.querySelector(":scope > .section-heading");
    if (!heading) continue;
    section.dataset.accordionReady = "1";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "accordion-toggle";
    toggle.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
    heading.appendChild(toggle);
    const body = document.createElement("div");
    body.className = "accordion-body";
    const inner = document.createElement("div");
    inner.className = "accordion-inner";
    body.appendChild(inner);
    while (heading.nextSibling) inner.appendChild(heading.nextSibling);
    section.appendChild(body);
    setupAccordion({ root: section, toggle, body, inner, open: true, animate: false });
  }
}
