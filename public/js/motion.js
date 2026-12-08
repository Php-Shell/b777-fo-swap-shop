function gsapLib() {
  return window.gsap;
}

export function prefersReducedMotion() {
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

export function initMotion() {
  if (gsapLib()) document.documentElement.classList.add("gsap-motion");
}

export function animateView(element) {
  const g = gsapLib();
  if (!g || !element || prefersReducedMotion()) return;
  g.fromTo(
    element,
    { opacity: 0, y: 10 },
    {
      opacity: 1,
      y: 0,
      duration: 0.32,
      ease: "power2.out",
      clearProps: "opacity,transform"
    }
  );
}

export function animateCards(cards) {
  const g = gsapLib();
  const list = Array.isArray(cards) ? cards : Array.from(cards || []);
  if (!g || !list.length || prefersReducedMotion()) return;
  g.fromTo(
    list,
    { opacity: 0, y: 16, scale: 0.985 },
    {
      opacity: 1,
      y: 0,
      scale: 1,
      duration: 0.42,
      stagger: 0.045,
      ease: "power3.out",
      clearProps: "opacity,transform"
    }
  );
}

export function animateNavOut(nav, onComplete) {
  const g = gsapLib();
  if (!g || !nav) {
    onComplete?.();
    return;
  }
  g.killTweensOf(nav);
  if (prefersReducedMotion()) {
    onComplete?.();
    return;
  }
  const centered = document.body.classList.contains("nav-bottom");
  g.set(nav, { xPercent: centered ? -50 : 0, x: 0, opacity: 1 });
  g.to(nav, {
    x: window.innerWidth,
    opacity: 0,
    duration: 0.26,
    ease: "power2.in",
    onComplete: () => onComplete?.()
  });
}

export function animateNavIn(nav, { centered = false, onComplete } = {}) {
  const g = gsapLib();
  if (!g || !nav) {
    onComplete?.();
    return;
  }
  g.killTweensOf(nav);
  if (prefersReducedMotion()) {
    g.set(nav, { clearProps: "transform,opacity" });
    onComplete?.();
    return;
  }
  g.set(nav, {
    xPercent: centered ? -50 : 0,
    x: -window.innerWidth,
    opacity: 0
  });
  g.to(nav, {
    x: 0,
    opacity: 1,
    duration: 0.42,
    ease: "power3.out",
    clearProps: "transform,opacity",
    onComplete: () => onComplete?.()
  });
}

export function animateCompactIn(element) {
  const g = gsapLib();
  if (!g || !element || prefersReducedMotion()) return;
  g.killTweensOf(element);
  g.fromTo(
    element,
    { opacity: 0, y: -18, scale: 0.94 },
    {
      opacity: 1,
      y: 0,
      scale: 1,
      duration: 0.5,
      ease: "back.out(1.7)",
      clearProps: "transform,opacity"
    }
  );
}

export function animateCompactOut(element, onComplete) {
  const g = gsapLib();
  if (!g || !element || prefersReducedMotion()) {
    onComplete?.();
    return;
  }
  g.killTweensOf(element);
  g.to(element, {
    opacity: 0,
    y: -12,
    scale: 0.97,
    duration: 0.2,
    ease: "power2.in",
    onComplete: () => {
      g.set(element, { clearProps: "transform,opacity" });
      onComplete?.();
    }
  });
}

export function pulseElement(element) {
  const g = gsapLib();
  if (!g || !element || prefersReducedMotion()) return;
  g.fromTo(
    element,
    { scale: 0.84, rotate: -16 },
    {
      scale: 1,
      rotate: 0,
      duration: 0.36,
      ease: "back.out(2.2)",
      clearProps: "transform"
    }
  );
}
