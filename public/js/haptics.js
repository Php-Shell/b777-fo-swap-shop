const PATTERNS = {
  tap: 10,
  success: [18, 55, 18, 55, 42],
  failure: [45, 80, 45, 80, 100],
  notification: 22,
  double: [14, 55, 14]
};

let pending = null;
let lastFlushAt = 0;

function vibrate(pattern) {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(pattern);
    }
  } catch {
    // Haptics are best-effort and never block the interface.
  }
}

export function haptic(type = "tap") {
  const pattern = PATTERNS[type] || PATTERNS.tap;
  vibrate(pattern);
  if (typeof document !== "undefined" && document.hidden) {
    pending = pattern;
  }
}

function flush() {
  if (typeof document === "undefined" || document.hidden || !pending) return;
  const pattern = pending;
  pending = null;
  const now = Date.now();
  if (now - lastFlushAt < 500) return;
  lastFlushAt = now;
  vibrate(pattern);
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", flush);
}
