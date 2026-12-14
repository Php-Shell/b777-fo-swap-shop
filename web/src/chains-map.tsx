import { useEffect, useId, useMemo, useState } from "react";
import DottedMap from "dotted-map";
import { motion } from "framer-motion";

import { AIRPORT_COORDS } from "./airportCoords";

const BASE_CODES = new Set(["DXB", "DWC"]);
const SWAP_1 = "#c8a45c";
const SWAP_2 = "#2f93a4";
const TARGET = "#7c63c9";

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

export function ChainsWorldMap({ chain }: { chain: any }) {
  const [dark, setDark] = useState(
    () => typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "dark"
  );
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
    const trips = [
      { key: "s1give", color: SWAP_1, dashed: true, side: -1, duty: duties[0].duty, label: "Swap 1 · give", from: baseCode(duties[0].duty), to: destinationCode(duties[0].duty), person: duties[0].label },
      { key: "s1get", color: SWAP_1, dashed: false, side: 1, duty: duties[1].duty, label: "Swap 1 · get", from: baseCode(duties[1].duty), to: destinationCode(duties[1].duty), person: duties[1].label },
      { key: "s2give", color: SWAP_2, dashed: true, side: -1, duty: duties[1].duty, label: "Swap 2 · give", from: baseCode(duties[1].duty), to: destinationCode(duties[1].duty), person: duties[1].label },
      { key: "s2get", color: SWAP_2, dashed: false, side: 1, duty: duties[2].duty, label: "Swap 2 · get", from: baseCode(duties[2].duty), to: destinationCode(duties[2].duty), person: duties[2].label }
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
      toPoint: pin(trip.to)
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
    const bases = [...new Set(trips.map((trip) => trip.from))].map((code) => ({ code, point: pin(code) }));
    const destinations = [
      { key: "original", label: "Swap 1 · give", code: trips[0].to, point: pin(trips[0].to), duty: duties[0].duty, color: SWAP_1 },
      { key: "bridge", label: "Bridge", code: trips[1].to, point: pin(trips[1].to), duty: duties[1].duty, color: "#64748b" },
      { key: "target", label: "You get", code: trips[3].to, point: pin(trips[3].to), duty: duties[2].duty, color: TARGET }
    ];
    return { trips: drawn, points, vb, bases, destinations };
  }, [chain]);

  if (!data) {
    return (
      <div className="rounded-xl border border-dashed border-black/10 px-3 py-2 text-[10px] text-neutral-500 dark:border-white/10 dark:text-neutral-400">
        Route map preview unavailable for these airports.
      </div>
    );
  }

  const targetDestination = data.destinations.find((item) => item.key === "target")!;

  return (
    <div className="overflow-hidden rounded-2xl border border-black/10 bg-white/40 dark:border-white/10 dark:bg-white/[0.04]">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2.5 text-[10px] font-semibold text-neutral-500 dark:text-neutral-400">
        <span className="uppercase tracking-[0.16em]">Route map</span>
        <span className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1.5"><i className="size-1.5 rounded-full bg-[#c8a45c]" /> Swap 1</span>
          <span className="flex items-center gap-1.5"><i className="size-1.5 rounded-full bg-[#2f93a4]" /> Swap 2</span>
          <span className="flex items-center gap-1.5"><i className="size-1.5 rounded-full bg-[#7c63c9]" /> You get</span>
          <span className="text-[9px] font-medium uppercase tracking-wider opacity-70">dashed give · solid get</span>
        </span>
      </div>
      <div className="relative mt-1 w-full" style={{ aspectRatio: `${data.vb.w} / ${data.vb.h}` }}>
        <svg viewBox={`${data.vb.x} ${data.vb.y} ${data.vb.w} ${data.vb.h}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
          <defs>
            <filter id={`map-glow-${uid}`} x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="0.45" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          {data.points.map((point, index) => (
            <circle key={`dot-${index}`} cx={point.x} cy={point.y} r={0.26} fill={dark ? "#ffffff55" : "#0a2d3622"} />
          ))}
          {data.trips.map((trip) => {
            const path = curve(trip.fromPoint, trip.toPoint, trip.side);
            const id = `${uid}-${trip.key}`;
            return (
              <g key={trip.key}>
                <motion.path
                  id={id}
                  d={path}
                  fill="none"
                  stroke={trip.color}
                  strokeWidth={0.72}
                  strokeLinecap="round"
                  strokeDasharray={trip.dashed ? "1.3 1.4" : undefined}
                  filter={`url(#map-glow-${uid})`}
                  initial={{ pathLength: 0, opacity: 0.35 }}
                  animate={{ pathLength: [0, 1, 1, 0], opacity: [0.35, 1, 0.9, 0.15] }}
                  transition={{ duration: 4.2, times: [0, 0.34, 0.7, 1], delay: trip.key.startsWith("s2") ? 0.7 : 0, repeat: Infinity, ease: "easeInOut" }}
                />
                <circle r="0.85" fill={trip.color} filter={`url(#map-glow-${uid})`}>
                  <animateMotion dur="2.8s" begin={trip.key.startsWith("s2") ? "0.7s" : "0s"} repeatCount="indefinite">
                    <mpath href={`#${id}`} />
                  </animateMotion>
                </circle>
              </g>
            );
          })}
          {data.bases.map((base) => (
            <g key={`base-${base.code}`}>
              <circle cx={base.point.x} cy={base.point.y} r="1.1" fill={dark ? "#e7c77c" : "#8a6a1f"} />
              <circle cx={base.point.x} cy={base.point.y} r="2.4" fill="none" stroke={dark ? "#e7c77c" : "#8a6a1f"} strokeWidth="0.25" opacity="0.5" />
            </g>
          ))}
          <g>
            <circle cx={targetDestination.point.x} cy={targetDestination.point.y} r="1.5" fill={TARGET} />
            <circle cx={targetDestination.point.x} cy={targetDestination.point.y} r="2.6" fill="none" stroke={TARGET} strokeWidth="0.35" opacity="0.8">
              <animate attributeName="r" values="2.4;7;2.4" dur="2.8s" repeatCount="indefinite" />
              <animate attributeName="opacity" values="0.75;0;0.75" dur="2.8s" repeatCount="indefinite" />
            </circle>
            <circle cx={targetDestination.point.x} cy={targetDestination.point.y} r="2.6" fill="none" stroke={TARGET} strokeWidth="0.3" opacity="0.6">
              <animate attributeName="r" values="2.4;7;2.4" dur="2.8s" begin="1.4s" repeatCount="indefinite" />
              <animate attributeName="opacity" values="0.6;0;0.6" dur="2.8s" begin="1.4s" repeatCount="indefinite" />
            </circle>
          </g>
        </svg>
        {data.bases.map((base) => {
          const left = ((base.point.x - data.vb.x) / data.vb.w) * 100;
          const top = ((base.point.y - data.vb.y) / data.vb.h) * 100;
          return (
            <div
              key={`base-label-${base.code}`}
              className="absolute z-10 -translate-x-1/2 -translate-y-[135%] rounded-lg border border-black/10 bg-white/90 px-2 py-1 shadow-sm backdrop-blur dark:border-white/15 dark:bg-neutral-900/90"
              style={{ left: `${Math.min(90, Math.max(10, left))}%`, top: `${Math.min(88, Math.max(12, top))}%` }}
            >
              <span className="block whitespace-nowrap text-[9px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">Dubai · {base.code}</span>
            </div>
          );
        })}
        {data.destinations.map((item) => {
          const left = ((item.point.x - data.vb.x) / data.vb.w) * 100;
          const top = ((item.point.y - data.vb.y) / data.vb.h) * 100;
          const isTarget = item.key === "target";
          return (
            <div
              key={`dest-${item.key}`}
              className={`absolute z-10 -translate-x-1/2 translate-y-2 rounded-lg border bg-white/90 px-2 py-1 shadow-sm backdrop-blur dark:bg-neutral-900/90 ${isTarget ? "border-[#7c63c9]/60" : "border-black/10 dark:border-white/15"}`}
              style={{ left: `${Math.min(90, Math.max(10, left))}%`, top: `${Math.min(86, Math.max(6, top))}%` }}
            >
              <span className="block whitespace-nowrap text-[9px] font-bold uppercase tracking-wider" style={{ color: isTarget ? TARGET : undefined }}>
                {item.label} · {item.code}
              </span>
              <span className="block whitespace-nowrap text-[10px] font-bold text-neutral-900 dark:text-white">Staff {staffOf(item.duty)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
