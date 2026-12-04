let initialized = false;
let tooltip = null;
let current = null;
let pinned = false;

export function initInfoBubbles() {
  if (initialized) return;
  initialized = true;
  tooltip = document.createElement("div");
  tooltip.className = "info-tooltip";
  tooltip.setAttribute("role", "tooltip");
  tooltip.hidden = true;
  document.body.appendChild(tooltip);
  for (const dot of document.querySelectorAll(".info-dot")) bind(dot);
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".info-dot")) hide();
  });
  window.addEventListener("resize", () => {
    if (current) position(current);
  });
  window.addEventListener(
    "scroll",
    () => {
      if (!pinned) hide();
      else if (current) position(current);
    },
    { passive: true }
  );
}

function bind(dot) {
  const text = dot.getAttribute("data-tip") || dot.getAttribute("aria-label") || "";
  if (text) dot.setAttribute("aria-label", text);
  dot.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse") show(dot);
  });
  dot.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse" && !pinned) hide();
  });
  dot.addEventListener("focus", () => {
    if (!pinned) show(dot);
  });
  dot.addEventListener("blur", () => {
    if (!pinned) hide();
  });
  dot.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (pinned && current === dot) {
      hide();
    } else {
      pinned = true;
      show(dot);
    }
  });
  dot.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hide();
  });
}

function show(dot) {
  const text = dot.getAttribute("data-tip") || dot.getAttribute("aria-label") || "";
  if (!text) return;
  current = dot;
  tooltip.textContent = text;
  tooltip.hidden = false;
  position(dot);
}

function position(dot) {
  if (!tooltip || tooltip.hidden) return;
  const rect = dot.getBoundingClientRect();
  const margin = 8;
  const maxWidth = Math.min(320, window.innerWidth - margin * 2);
  tooltip.style.width = `${maxWidth}px`;
  tooltip.style.left = "0px";
  tooltip.style.top = "0px";
  const tooltipRect = tooltip.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  let left = rect.left + rect.width / 2 - maxWidth / 2;
  left = Math.max(margin, Math.min(left, viewportWidth - maxWidth - margin));
  let top = rect.bottom + 8;
  if (top + tooltipRect.height > viewportHeight - margin) {
    top = Math.max(margin, rect.top - tooltipRect.height - 8);
  }
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}

function hide() {
  if (tooltip) tooltip.hidden = true;
  current = null;
  pinned = false;
}
