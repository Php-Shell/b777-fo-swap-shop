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
  return (duty?.routeCodes || []).map((code: any) => String(code).toUpperCase()).filter((code) => /^[A-Z]{3}$/.test(code));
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

function routeSequence(duty: any) {
  const base = baseCode(duty);
  let codes = routeCodes(duty);
  if (!codes.length) codes = [base, destinationCode(duty)].filter(Boolean);
  if (!BASE_CODES.has(codes[0])) codes = [base, ...codes];
  return codes.filter((code, index) => index === 0 || code !== codes[index - 1]);
}

function distance(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const lat1 = a.lat * rad;
  const lat2 = b.lat * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function turnaroundCode(duty: any, codes: string[]) {
  const base = baseCode(duty);
  const baseCoord = AIRPORT_COORDS[base];
  let best = codes.find((code) => !BASE_CODES.has(code)) || codes[codes.length - 1] || base;
  let bestDistance = -1;
  for (const code of codes) {
    if (BASE_CODES.has(code)) continue;
    const coord = AIRPORT_COORDS[code];
    if (!coord || !baseCoord) continue;
    const d = distance(baseCoord, coord);
    if (d > bestDistance) {
      bestDistance = d;
      best = code;
    }
  }
  return best;
}

function staffOf(duty: any) {
  return duty?.staffNumber || "—";
}

function curvePath(points: { x: number; y: number }[], side = 1) {
  if (!points.length) return "";
  let path = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.max(Math.hypot(dx, dy), 1);
    const lift = Math.min(Math.max(length * 0.12, 1), 9) * side;
    path += ` Q ${(a.x + b.x) / 2} ${(a.y + b.y) / 2 - lift} ${b.x} ${b.y}`;
  }
  return path;
}

function bubblePosition(leftPct: number, topPct: number, { width = 26, height = 12, jitter = 0 } = {}) {
  let placeLeft = leftPct < 50;
  if (leftPct < 12) placeLeft = false;
  if (leftPct > 88) placeLeft = true;
  const gap = 2.2 + jitter * 0.25;
  let left = placeLeft ? leftPct - gap - width : leftPct + gap;
  left = Math.min(98 - width, Math.max(1, left));
  let top = topPct - height / 2;
  top = Math.min(98 - height, Math.max(1, top));
  return { left, top };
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
    const prepared = duties.map((entry) => {
      const codes = routeSequence(entry.duty);
      const turnaround = turnaroundCode(entry.duty, codes);
      return { ...entry, codes, turnaround };
    });
    if (prepared.some((entry) => entry.codes.some((code) => !AIRPORT_COORDS[code]))) return null;
    const map = new DottedMap({ height: 100, grid: "diagonal" });
    const pins = new Map<string, { x: number; y: number }>();
    const pin = (code: string) => {
      if (!pins.has(code)) pins.set(code, map.addPin(AIRPORT_COORDS[code]));
      return pins.get(code)!;
    };
    const routeData = prepared.map((entry) => ({
      ...entry,
      points: entry.codes.map(pin),
      turnaroundPoint: pin(entry.turnaround)
    }));
    const [original, bridge, target] = routeData;
    const trips = [
      { key: "s1give", color: SWAP_1, dashed: true, side: -1, points: original.points, city: original.turnaround, cityPoint: original.turnaroundPoint, duty: original.duty, person: original.label, label: "Swap 1 · give" },
      { key: "s1get", color: SWAP_1, dashed: false, side: 1, points: [...bridge.points].reverse(), city: bridge.turnaround, cityPoint: bridge.turnaroundPoint, duty: bridge.duty, person: bridge.label, label: "Swap 1 · get" },
      { key: "s2give", color: SWAP_2, dashed: true, side: -1, points: bridge.points, city: bridge.turnaround, cityPoint: bridge.turnaroundPoint, duty: bridge.duty, person: bridge.label, label: "Swap 2 · give" },
      { key: "s2get", color: SWAP_2, dashed: false, side: 1, points: [...target.points].reverse(), city: target.turnaround, cityPoint: target.turnaroundPoint, duty: target.duty, person: target.label, label: "Swap 2 · get" }
    ];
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
    const baseCodes = [...new Set(prepared.flatMap((entry) => entry.codes.filter((code) => BASE_CODES.has(code))))];
    const bases = baseCodes.map((code) => ({ code, point: pin(code) }));
    const turnarounds = routeData.map((entry) => ({
      key: entry.key,
      code: entry.turnaround,
      point: entry.turnaroundPoint,
      duty: entry.duty
    }));
    const airportDots = [...pins.entries()].map(([code, point]) => ({ code, point }));
    return { trips, points, vb, bases, turnarounds, airportDots };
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
  const isTarget = activeTrip.key === "s2get";
  const path = curvePath(activeTrip.points, activeTrip.side);
  const pathId = `${uid}-active`;
  const target = data.turnarounds.find((item) => item.key === "target")!;
  const bubbleLeft = ((activeTrip.cityPoint.x - data.vb.x) / data.vb.w) * 100;
  const bubbleTop = ((activeTrip.cityPoint.y - data.vb.y) / data.vb.h) * 100;
  const bubbleSeed = [...activeTrip.city].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const bubble = bubblePosition(bubbleLeft, bubbleTop, { width: 26, height: 12, jitter: bubbleSeed % 7 });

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
          {data.airportDots.map((airport) => (
            <circle key={`airport-${airport.code}`} cx={airport.point.x} cy={airport.point.y} r={0.42} fill={dark ? "#cbd5e1" : "#64748b"} opacity="0.65" />
          ))}
          {data.bases.map((base) => (
            <g key={`base-${base.code}`}>
              <circle cx={base.point.x} cy={base.point.y} r="0.7" fill={dark ? "#e7c77c" : "#8a6a1f"} />
              <circle cx={base.point.x} cy={base.point.y} r="1.6" fill="none" stroke={dark ? "#e7c77c" : "#8a6a1f"} strokeWidth="0.2" opacity="0.45" />
            </g>
          ))}
          <g>
            <circle cx={target.point.x} cy={target.point.y} r={isTarget ? 0.85 : 0.55} fill={isTarget ? TARGET : dark ? "#cbd5e1" : "#64748b"} opacity={isTarget ? 1 : 0.65} />
            {isTarget && (
              <g>
                <circle cx={target.point.x} cy={target.point.y} r="1.1" fill="none" stroke={TARGET} strokeWidth="0.24" opacity="0.8">
                  <animate attributeName="r" values="1.0;3.0;1.0" dur="2.6s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.7;0;0.7" dur="2.6s" repeatCount="indefinite" />
                </circle>
                <circle cx={target.point.x} cy={target.point.y} r="1.1" fill="none" stroke={TARGET} strokeWidth="0.2" opacity="0.5">
                  <animate attributeName="r" values="1.0;3.0;1.0" dur="2.6s" begin="1.3s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.5;0;0.5" dur="2.6s" begin="1.3s" repeatCount="indefinite" />
                </circle>
                {Array.from({ length: 8 }).map((_, index) => {
                  const angle = (index / 8) * Math.PI * 2;
                  const ux = Math.cos(angle);
                  const uy = Math.sin(angle);
                  const len = 1.1;
                  const start = 0.3;
                  const travel = 3.6;
                  const begin = `${(index * 0.035).toFixed(2)}s`;
                  return (
                    <g key={`spark-${index}`} transform={`translate(${target.point.x} ${target.point.y})`}>
                      <line
                        x1={(ux * start).toFixed(3)}
                        y1={(uy * start).toFixed(3)}
                        x2={(ux * (start + len)).toFixed(3)}
                        y2={(uy * (start + len)).toFixed(3)}
                        stroke={TARGET}
                        strokeWidth="0.22"
                        strokeLinecap="round"
                      >
                        <animateTransform attributeName="transform" type="translate" values={`0 0;${(ux * travel).toFixed(2)} ${(uy * travel).toFixed(2)}`} dur="0.5s" begin={begin} repeatCount="indefinite" />
                        <animate attributeName="opacity" values="0;1;0" dur="0.5s" begin={begin} repeatCount="indefinite" />
                      </line>
                    </g>
                  );
                })}
              </g>
            )}
          </g>
        </svg>
        {data.bases.map((base) => {
          const left = ((base.point.x - data.vb.x) / data.vb.w) * 100;
          const top = ((base.point.y - data.vb.y) / data.vb.h) * 100;
          const pos = bubblePosition(left, top, { width: 14, height: 6, jitter: 2 });
          return (
            <div key={`base-label-${base.code}`} className="absolute z-10" style={{ left: `${pos.left}%`, top: `${pos.top}%` }}>
              <div className="max-w-[14vw] rounded-md border border-black/10 bg-white/90 px-1.5 py-0.5 shadow-sm backdrop-blur dark:border-white/15 dark:bg-neutral-900/90">
                <span className="block text-[8px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">Dubai · {base.code}</span>
              </div>
            </div>
          );
        })}
        <div key={`bubble-${activeStep}`} className="absolute z-20" style={{ left: `${bubble.left}%`, top: `${bubble.top}%`, maxWidth: "26%" }}>
          <motion.div
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
            className={`rounded-md border bg-white/95 px-2 py-1 shadow-sm backdrop-blur dark:bg-neutral-900/95 ${isTarget ? "border-[#7c63c9]/60" : "border-black/10 dark:border-white/15"}`}
          >
            <span className="block text-[8px] font-bold uppercase leading-tight tracking-wider" style={{ color: isTarget ? TARGET : activeTrip.color }}>
              {activeTrip.label} · {activeTrip.city}
            </span>
            <span className="block text-[9px] font-bold leading-tight text-neutral-900 dark:text-white">
              {activeTrip.person} · Staff {staffOf(activeTrip.duty)}
            </span>
          </motion.div>
        </div>
      </div>
    </div>
  );
}
