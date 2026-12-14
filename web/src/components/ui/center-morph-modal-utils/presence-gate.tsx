"use client";

import { usePresence } from "framer-motion";
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";

export type PresenceGateRenderProps = {
  isPresent: boolean;
  gate: {
    onAnimationComplete?: () => void;
  };
};

/**
 * Coordinates exit animations for a small set of motion children inside
 * AnimatePresence. Each gated element reports its animation completion; once
 * all expected elements finish (or the fallback timer expires), the subtree is
 * safe to remove.
 */
export function PresenceGate({
  children,
  exitCount = 2,
}: {
  children: (props: PresenceGateRenderProps) => ReactNode;
  exitCount?: number;
}) {
  const presence = usePresence();
  const isPresent = Boolean(presence?.[0]);
  const safeToRemove = presence?.[1];
  const remainingRef = useRef(exitCount);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (isPresent) {
      remainingRef.current = exitCount;
      return;
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      safeToRemove?.();
    }, 800);
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [exitCount, isPresent, safeToRemove]);

  const onAnimationComplete = useCallback(() => {
    if (isPresent) return;
    remainingRef.current -= 1;
    if (remainingRef.current <= 0) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      safeToRemove?.();
    }
  }, [isPresent, safeToRemove]);

  const gate = useMemo(() => ({ onAnimationComplete }), [onAnimationComplete]);
  return <>{children({ isPresent, gate })}</>;
}
