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

export function animateNavEnter(nav, onComplete) {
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
  g.set(nav, { transformOrigin: "50% 100%", xPercent: -50 });
  g.fromTo(
    nav,
    { y: -window.innerHeight, opacity: 0, scaleX: 0.9, scaleY: 1.08, xPercent: -50 },
    {
      y: 0,
      opacity: 1,
      scaleX: 1,
      scaleY: 1,
      xPercent: -50,
      duration: 0.62,
      ease: "power4.out",
      clearProps: "transform,opacity",
      onComplete: () => onComplete?.()
    }
  );
}

export function animateNavExit(nav, onComplete) {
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
  g.set(nav, { transformOrigin: "50% 100%", xPercent: -50 });
  g.to(nav, {
    y: -window.innerHeight,
    opacity: 0,
    scaleX: 0.92,
    scaleY: 1.06,
    xPercent: -50,
    duration: 0.42,
    ease: "power3.in",
    onComplete: () => onComplete?.()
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
