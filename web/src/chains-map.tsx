import { useEffect, useId, useMemo, useState } from "react";
import DottedMap from "dotted-map";
import { motion } from "framer-motion";

import { AIRPORT_COORDS } from "./airportCoords";

const BASE_CODES = new Set(["DXB", "DWC"]);
const SWAP_1 = "#c8a45c";
const SWAP_2 = "#2f93a4";
const TARGET = "#7c63c9";
const STEP_MS = 2900;

function routeCodes(duty: any): string[] {
  return (duty?.routeCodes || []).map((code: any) => String(code).toUpperCase()).filter(Boolean);
}

function baseCode(duty: any) {
  const codes = routeCodes(duty);
  const found = codes.find((code) => BASE_CODES.has(code));
  if (found) return found;
  // CrewSouk duties are B777 trips out of Dubai: fall back to the home base
  // when the stored route has stripped it (freighters use DWC).
  return duty?.freighter ? "DWC" : "DXB";
}

function destinationCode(duty: any) {
  const codes = routeCodes(duty).filter((code) => !BASE_CODES.has(code));
  if (codes.length) return codes[codes.length - 1];
  const parts = String(duty?.route || "").split(/[–-]/).map((part) => part.trim()).filter(Boolean);
  return (parts[parts.length - 1] || "").toUpperCase();
}

function staffOf(duty: any) {
  return duty?.staffNumber || "—";
}

function curve(a: { x: number; y: number }, b: { x: number; y: number }, side = 1) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.max(Math.hypot(dx, dy), 1);
  const midX = (a.x + b.x) / 2;
  const midY = (a.y + b.y) / 2;
  const lift = Math.min(Math.max(length * 0.18, 2), 20) * side;
  return `M ${a.x} ${a.y} Q ${midX} ${midY - lift} ${b.x} ${b.y}`;
}

function bubblePlacement(leftPct: number, jitter = 0) {
  let placeLeft = leftPct < 50;
  if (leftPct < 10) placeLeft = false;
  if (leftPct > 90) placeLeft = true;
  const gap = 16 + jitter;
  return {
    placeLeft,
    transform: placeLeft
      ? `translate(calc(-100% - ${gap}px), calc(-50% - 6px))`
      : `translate(${gap}px, calc(-50% - 6px))`
  };
}

export function ChainsWorldMap({ chain }: { chain: any }) {
  const [dark, setDark] = useState(
    () => typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "dark"
  );
  const [activeStep, setActiveStep] = useState(0);
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");

  useEffect(() => {
    if (typeof document === "undefined") return;
    const observer = new MutationObserver(() => {
      setDark(document.documentElement.getAttribute("data-theme") === "dark");
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  const data = useMemo(() => {
    const duties = [
      { key: "original", label: "You", duty: chain.original },
      { key: "bridge", label: "P1", duty: chain.bridge },
      { key: "target", label: "P2", duty: chain.target }
    ];
    const originalBase = baseCode(duties[0].duty);
    const originalDest = destinationCode(duties[0].duty);
    const bridgeBase = baseCode(duties[1].duty);
    const bridgeDest = destinationCode(duties[1].duty);
    const targetBase = baseCode(duties[2].duty);
    const targetDest = destinationCode(duties[2].duty);
    // Give trips fly Dubai -> destination; get trips fly destination -> Dubai.
    const trips = [
      { key: "s1give", color: SWAP_1, dashed: true, side: -1, from: originalBase, to: originalDest, city: originalDest, duty: duties[0].duty, person: duties[0].label, label: "Swap 1 · give" },
      { key: "s1get", color: SWAP_1, dashed: false, side: 1, from: bridgeDest, to: bridgeBase, city: bridgeDest, duty: duties[1].duty, person: duties[1].label, label: "Swap 1 · get" },
      { key: "s2give", color: SWAP_2, dashed: true, side: -1, from: bridgeBase, to: bridgeDest, city: bridgeDest, duty: duties[1].duty, person: duties[1].label, label: "Swap 2 · give" },
      { key: "s2get", color: SWAP_2, dashed: false, side: 1, from: targetDest, to: targetBase, city: targetDest, duty: duties[2].duty, person: duties[2].label, label: "Swap 2 · get" }
    ];
    if (trips.some((trip) => !trip.from || !trip.to || !AIRPORT_COORDS[trip.from] || !AIRPORT_COORDS[trip.to])) {
      return null;
    }
    const map = new DottedMap({ height: 100, grid: "diagonal" });
    const pins = new Map<string, { x: number; y: number }>();
    const pin = (code: string) => {
      if (!pins.has(code)) pins.set(code, map.addPin(AIRPORT_COORDS[code]));
      return pins.get(code)!;
    };
    const drawn = trips.map((trip) => ({
      ...trip,
      fromPoint: pin(trip.from),
      toPoint: pin(trip.to),
      cityPoint: pin(trip.city)
    }));
    const all = [...pins.values()];
    const xs = all.map((point) => point.x);
    const ys = all.map((point) => point.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = Math.max(maxX - minX, 0.5);
    const spanY = Math.max(maxY - minY, 0.5);
    const padX = Math.max(spanX * 0.26, 7);
    const padY = Math.max(spanY * 0.32, 6);
    const vb = { x: minX - padX, y: minY - padY, w: spanX + padX * 2, h: spanY + padY * 2 };
    const points = map.getPoints().filter(
      (point) => point.x >= vb.x - 2 && point.x <= vb.x + vb.w + 2 && point.y >= vb.y - 2 && point.y <= vb.y + vb.h + 2
    );
    const bases = [...new Set([originalBase, bridgeBase, targetBase])].map((code) => ({ code, point: pin(code) }));
    const destinations = [
      { key: "original", code: originalDest, point: pin(originalDest), duty: duties[0].duty },
      { key: "bridge", code: bridgeDest, point: pin(bridgeDest), duty: duties[1].duty },
      { key: "target", code: targetDest, point: pin(targetDest), duty: duties[2].duty }
    ];
    return { trips: drawn, points, vb, bases, destinations };
  }, [chain]);

  useEffect(() => {
    if (!data) return;
    const timer = window.setInterval(
      () => setActiveStep((step) => (step + 1) % data.trips.length),
      STEP_MS
    );
    return () => window.clearInterval(timer);
  }, [data]);

  if (!data) {
    return (
      <div className="rounded-xl border border-dashed border-black/10 px-3 py-2 text-[10px] text-neutral-500 dark:border-white/10 dark:text-neutral-400">
        Route map preview unavailable for these airports.
      </div>
    );
  }

  const activeTrip = data.trips[activeStep % data.trips.length];
  const activeDestination = data.destinations.find((item) => item.code === activeTrip.city) || data.destinations[0];
  const isTarget = activeTrip.key === "s2get";
  const path = curve(activeTrip.fromPoint, activeTrip.toPoint, activeTrip.side);
  const pathId = `${uid}-active`;
  const targetDestination = data.destinations.find((item) => item.key === "target")!;
  const bubbleSeed = [...activeTrip.city].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const bubbleLeft = ((activeDestination.point.x - data.vb.x) / data.vb.w) * 100;
  const bubbleTop = ((activeDestination.point.y - data.vb.y) / data.vb.h) * 100;
  const bubbleSide = bubblePlacement(bubbleLeft, bubbleSeed % 7);

  return (
    <div className="overflow-hidden rounded-2xl border border-black/10 bg-white/40 dark:border-white/10 dark:bg-white/[0.04]">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2.5 text-[10px] font-semibold text-neutral-500 dark:text-neutral-400">
        <span className="flex items-center gap-2 uppercase tracking-[0.16em]">
          Route map
          <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[9px] tracking-normal text-neutral-500 dark:bg-white/10 dark:text-neutral-300">
            Step {activeStep + 1}/{data.trips.length}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1.5"><i className="size-1.5 rounded-full bg-[#c8a45c]" /> Swap 1</span>
          <span className="flex items-center gap-1.5"><i className="size-1.5 rounded-full bg-[#2f93a4]" /> Swap 2</span>
          <span className="flex items-center gap-1.5"><i className="size-1.5 rounded-full bg-[#7c63c9]" /> You get</span>
        </span>
      </div>
      <div className="relative mt-1 w-full" style={{ aspectRatio: `${data.vb.w} / ${data.vb.h}` }}>
        <svg viewBox={`${data.vb.x} ${data.vb.y} ${data.vb.w} ${data.vb.h}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
          <defs>
            <filter id={`map-glow-${uid}`} x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="0.3" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          {data.points.map((point, index) => (
            <circle key={`dot-${index}`} cx={point.x} cy={point.y} r={0.16} fill={dark ? "#ffffff44" : "#0a2d361f"} />
          ))}
          <g key={`active-${activeStep}`}>
            <motion.path
              id={pathId}
              d={path}
              fill="none"
              stroke={activeTrip.color}
              strokeWidth={0.52}
              strokeLinecap="round"
              strokeDasharray={activeTrip.dashed ? "1.4 1.6" : undefined}
              filter={`url(#map-glow-${uid})`}
              initial={{ pathLength: 0, opacity: 0.4 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{ duration: 1.4, ease: "easeInOut" }}
            />
            <g>
              <path
                d="M -0.75 -0.55 L 0.75 0 L -0.75 0.55"
                fill="none"
                stroke={activeTrip.color}
                strokeWidth={0.22}
                strokeLinecap="round"
                strokeLinejoin="round"
                filter={`url(#map-glow-${uid})`}
              />
              <animateMotion dur="2.4s" repeatCount="indefinite" rotate="auto">
                <mpath href={`#${pathId}`} />
              </animateMotion>
            </g>
          </g>
          {data.bases.map((base) => (
            <g key={`base-${base.code}`}>
              <circle cx={base.point.x} cy={base.point.y} r="0.7" fill={dark ? "#e7c77c" : "#8a6a1f"} />
              <circle cx={base.point.x} cy={base.point.y} r="1.6" fill="none" stroke={dark ? "#e7c77c" : "#8a6a1f"} strokeWidth="0.2" opacity="0.45" />
            </g>
          ))}
          {data.destinations.map((item) => {
            const active = item.code === activeTrip.city;
            const showTarget = isTarget && item.key === "target";
            return (
              <g key={`dest-dot-${item.key}`}>
                <circle cx={item.point.x} cy={item.point.y} r={active ? 0.8 : 0.5} fill={showTarget ? TARGET : active ? activeTrip.color : dark ? "#cbd5e1" : "#64748b"} opacity={active ? 1 : 0.7} />
                {showTarget && (
                  <g>
                    <circle cx={item.point.x} cy={item.point.y} r="1.1" fill="none" stroke={TARGET} strokeWidth="0.24" opacity="0.8">
                      <animate attributeName="r" values="1.0;3.0;1.0" dur="2.6s" repeatCount="indefinite" />
                      <animate attributeName="opacity" values="0.7;0;0.7" dur="2.6s" repeatCount="indefinite" />
                    </circle>
                    <circle cx={item.point.x} cy={item.point.y} r="1.1" fill="none" stroke={TARGET} strokeWidth="0.2" opacity="0.5">
                      <animate attributeName="r" values="1.0;3.0;1.0" dur="2.6s" begin="1.3s" repeatCount="indefinite" />
                      <animate attributeName="opacity" values="0.5;0;0.5" dur="2.6s" begin="1.3s" repeatCount="indefinite" />
                    </circle>
                    {[0, 60, 120, 180, 240, 300].map((angle, index) => {
                      const radians = (angle * Math.PI) / 180;
                      const dx = (Math.cos(radians) * 2.2).toFixed(2);
                      const dy = (Math.sin(radians) * 2.2).toFixed(2);
                      return (
                        <circle key={`spark-${index}`} cx={item.point.x} cy={item.point.y} r="0.26" fill={TARGET}>
                          <animateTransform attributeName="transform" type="translate" values={`0 0;${dx} ${dy}`} dur="2.4s" begin={`${index * 0.16}s`} repeatCount="indefinite" />
                          <animate attributeName="opacity" values="0;0.95;0" dur="2.4s" begin={`${index * 0.16}s`} repeatCount="indefinite" />
                        </circle>
                      );
                    })}
                  </g>
                )}
              </g>
            );
          })}
        </svg>
        {data.bases.map((base) => {
          const left = ((base.point.x - data.vb.x) / data.vb.w) * 100;
          const top = ((base.point.y - data.vb.y) / data.vb.h) * 100;
          const side = bubblePlacement(left, 2);
          return (
            <div key={`base-label-${base.code}`} className="absolute z-10" style={{ left: `${left}%`, top: `${top}%`, transform: side.transform }}>
              <div className="rounded-md border border-black/10 bg-white/90 px-1.5 py-0.5 shadow-sm backdrop-blur dark:border-white/15 dark:bg-neutral-900/90">
                <span className="block whitespace-nowrap text-[8px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">Dubai · {base.code}</span>
              </div>
            </div>
          );
        })}
        <div key={`bubble-wrap-${activeStep}`} className="absolute z-20" style={{ left: `${bubbleLeft}%`, top: `${bubbleTop}%`, transform: bubbleSide.transform }}>
          <motion.div
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
            className={`rounded-md border bg-white/95 px-2 py-1 shadow-sm backdrop-blur dark:bg-neutral-900/95 ${isTarget ? "border-[#7c63c9]/60" : "border-black/10 dark:border-white/15"}`}
          >
            <span className="block whitespace-nowrap text-[8px] font-bold uppercase tracking-wider" style={{ color: isTarget ? TARGET : activeTrip.color }}>
              {activeTrip.label} · {activeDestination.code}
            </span>
            <span className="block whitespace-nowrap text-[9px] font-bold text-neutral-900 dark:text-white">
              {activeTrip.person} · Staff {staffOf(activeTrip.duty)}
            </span>
          </motion.div>
        </div>
      </div>
    </div>
  );
}
