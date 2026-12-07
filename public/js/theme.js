const STORAGE_KEY = "swap_theme";
const REVEAL_ATTR = "data-theme-reveal";
const REVEAL_STYLE_ID = "crewsouk-theme-reveal";
const REVEAL_CSS = `html[${REVEAL_ATTR}]::view-transition-old(root),html[${REVEAL_ATTR}]::view-transition-new(root){animation:none;mix-blend-mode:normal}html[${REVEAL_ATTR}]::view-transition-group(theme-origin){animation:none!important}`;
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
const EASE_IN_OUT = "cubic-bezier(0.65, 0, 0.35, 1)";
const EASE_REVEAL = "cubic-bezier(0.65, 0, 0.2, 1)";

function currentTheme() {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

function themeColor(theme) {
  return theme === "dark" ? "#0b141b" : "#0f3345";
}

function updateButtons() {
  const dark = currentTheme() === "dark";
  const label = dark ? "Switch to light mode" : "Switch to dark mode";
  for (const button of document.querySelectorAll("[data-theme-toggle]")) {
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
  }
}

function applyTheme(theme, { persist = true } = {}) {
  const next = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", next);
  document.documentElement.style.colorScheme = next;
  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage can be unavailable in private contexts.
    }
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", themeColor(next));
  updateButtons();
}

function prefersReducedMotion() {
  return Boolean(
    typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

function ensureRevealStyle() {
  if (document.getElementById(REVEAL_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = REVEAL_STYLE_ID;
  style.textContent = REVEAL_CSS;
  document.head.appendChild(style);
}

function themeParts(button) {
  return Array.from(button.querySelectorAll(".theme-ray, .theme-disc, .theme-bite")).map(
    (el) => {
      let kind = "disc";
      if (el.classList.contains("theme-ray")) kind = "ray";
      else if (el.classList.contains("theme-bite")) kind = "bite";
      return { el, kind, index: Number(el.dataset.index || 0) };
    }
  );
}

function snapshotParts(parts) {
  const snapshot = new Map();
  for (const { el } of parts) {
    const style = getComputedStyle(el);
    snapshot.set(el, { opacity: style.opacity, transform: style.transform });
    for (const animation of el.getAnimations()) animation.cancel();
  }
  return snapshot;
}

function timingFor(kind, index, toDark) {
  if (kind === "ray") {
    return {
      delay: toDark ? index * 18 : 140 + index * 22,
      duration: 260,
      easing: EASE_OUT
    };
  }
  if (kind === "bite") {
    return { delay: toDark ? 60 : 0, duration: 380, easing: EASE_IN_OUT };
  }
  return { delay: toDark ? 40 : 0, duration: 380, easing: EASE_OUT };
}

function morphParts(parts, snapshot, toDark) {
  if (prefersReducedMotion()) return;
  for (const part of parts) {
    const frame = snapshot.get(part.el);
    if (!frame) continue;
    part.el.animate([frame, {}], {
      ...timingFor(part.kind, part.index, toDark),
      fill: "backwards"
    });
  }
}

function switchTheme(button) {
  const next = currentTheme() === "dark" ? "light" : "dark";
  const reduced = prefersReducedMotion();
  const parts = themeParts(button);
  const snapshot = reduced ? null : snapshotParts(parts);
  const apply = () => {
    applyTheme(next);
    if (!reduced && snapshot) morphParts(parts, snapshot, next === "dark");
  };
  // Apply instantly. A page-wide view-transition snapshot is too slow on large
  // markets; the theme change and icon morph should start on the tap.
  apply();
  return;
  const canReveal =
    typeof document.startViewTransition === "function" &&
    !reduced &&
    !document.activeViewTransition;
  if (!canReveal) {
    apply();
    return;
  }

  const rect = button.getBoundingClientRect();
  const fallbackX = rect.left + rect.width / 2;
  const fallbackY = rect.top + rect.height / 2;
  const root = document.documentElement;
  ensureRevealStyle();
  root.setAttribute(REVEAL_ATTR, "");

  const clearOriginName = () => {
    for (const toggle of document.querySelectorAll("[data-theme-toggle]")) {
      toggle.style.viewTransitionName = "";
    }
  };

  let transition;
  try {
    clearOriginName();
    button.style.viewTransitionName = "theme-origin";
    transition = document.startViewTransition(() => apply());
  } catch {
    clearOriginName();
    root.removeAttribute(REVEAL_ATTR);
    apply();
    return;
  }

  transition.ready
    .then(() => {
      const group = getComputedStyle(
        document.documentElement,
        "::view-transition-group(theme-origin)"
      );
      const rootStyle = getComputedStyle(
        document.documentElement,
        "::view-transition-new(root)"
      );
      const width = parseFloat(group.width) || 0;
      const height = parseFloat(group.height) || 0;
      let originX = fallbackX;
      let originY = fallbackY;
      if (width && height) {
        const matrix = new DOMMatrixReadOnly(
          group.transform === "none" ? "matrix(1, 0, 0, 1, 0, 0)" : group.transform
        );
        originX = matrix.m41 + (parseFloat(group.left) || 0) + width / 2;
        originY = matrix.m42 + (parseFloat(group.top) || 0) + height / 2;
      }
      const viewportWidth = parseFloat(rootStyle.width) || window.innerWidth;
      const viewportHeight = parseFloat(rootStyle.height) || window.innerHeight;
      const radius = Math.hypot(
        Math.max(originX, viewportWidth - originX),
        Math.max(originY, viewportHeight - originY)
      );
      root.animate(
        {
          clipPath: [
            `circle(0px at ${originX}px ${originY}px)`,
            `circle(0px at ${originX}px ${originY}px)`,
            `circle(${radius}px at ${originX}px ${originY}px)`
          ],
          offset: [0, 0.08, 1]
        },
        {
          duration: 700,
          easing: EASE_REVEAL,
          pseudoElement: "::view-transition-new(root)"
        }
      );
    })
    .catch(() => {
      // The theme is already applied if the transition is skipped.
    });

  transition.finished
    .catch(() => {
      // The theme is already applied if the transition is aborted.
    })
    .finally(() => {
      clearOriginName();
      root.removeAttribute(REVEAL_ATTR);
    });
}

export function initTheme() {
  if (window.__swapThemeReady) {
    updateButtons();
    return;
  }
  window.__swapThemeReady = true;
  for (const button of document.querySelectorAll("[data-theme-toggle]")) {
    button.addEventListener("click", () => switchTheme(button));
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", themeColor(currentTheme()));
  updateButtons();
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  media?.addEventListener?.("change", (event) => {
    let stored = null;
    try {
      stored = localStorage.getItem(STORAGE_KEY);
    } catch {
      stored = null;
    }
    if (!stored) applyTheme(event.matches ? "dark" : "light", { persist: false });
  });
}
