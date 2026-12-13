import { useEffect, useId, useMemo, useState } from "react";
import DottedMap from "dotted-map";
import { motion } from "framer-motion";

import { AIRPORT_COORDS } from "./airportCoords";

function destinationCode(duty: any) {
  const codes = (duty?.routeCodes || []).map(String).filter(Boolean);
  const dest = codes.filter((code: string) => code !== "DXB" && code !== "DWC").pop();
  if (dest) return dest;
  const parts = String(duty?.route || "").split(/[–-]/).map((part) => part.trim()).filter(Boolean);
  return parts[parts.length - 1] || "";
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
  const lift = Math.min(Math.max(length * 0.16, 2), 18) * side;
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
    const entries = [
      { key: "original", label: "You", duty: chain.original, color: "#c8a45c" },
      { key: "bridge", label: "P1", duty: chain.bridge, color: "#2f93a4" },
      { key: "target", label: "P2", duty: chain.target, color: "#7c63c9" }
    ];
    const map = new DottedMap({ height: 100, grid: "diagonal" });
    const items = entries.map((entry) => {
      const code = destinationCode(entry.duty);
      const coord = AIRPORT_COORDS[code];
      if (!coord) return null;
      const point = map.addPin(coord);
      return { ...entry, code, point };
    });
    if (items.some((item) => !item)) return null;
    const pins = items as { key: string; label: string; duty: any; color: string; code: string; point: { x: number; y: number } }[];
    const xs = pins.map((pin) => pin.point.x);
    const ys = pins.map((pin) => pin.point.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = Math.max(maxX - minX, 0.5);
    const spanY = Math.max(maxY - minY, 0.5);
    const padX = Math.max(spanX * 0.3, 7);
    const padY = Math.max(spanY * 0.35, 6);
    const vb = { x: minX - padX, y: minY - padY, w: spanX + padX * 2, h: spanY + padY * 2 };
    const points = map.getPoints().filter(
      (point) => point.x >= vb.x - 2 && point.x <= vb.x + vb.w + 2 && point.y >= vb.y - 2 && point.y <= vb.y + vb.h + 2
    );
    return { items: pins, points, vb };
  }, [chain]);

  if (!data) {
    return (
      <div className="rounded-xl border border-dashed border-black/10 px-3 py-2 text-[10px] text-neutral-500 dark:border-white/10 dark:text-neutral-400">
        Route map preview unavailable for these airports.
      </div>
    );
  }
  const byKey = Object.fromEntries(data.items.map((item) => [item.key, item]));
  const arcs = [
    { key: "swap1", from: byKey.original, to: byKey.bridge, color: "#c8a45c", dashed: false, label: "Swap 1", delay: 0 },
    { key: "swap2", from: byKey.bridge, to: byKey.target, color: "#2f93a4", dashed: false, label: "Swap 2", delay: 0.6 },
    { key: "achieve", from: byKey.original, to: byKey.target, color: "#7c63c9", dashed: true, label: "You achieve", delay: 1.4 }
  ];
  return (
    <div className="overflow-hidden rounded-2xl border border-black/10 bg-white/40 dark:border-white/10 dark:bg-white/[0.04]">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2.5 text-[10px] font-semibold text-neutral-500 dark:text-neutral-400">
        <span className="uppercase tracking-[0.16em]">Route map</span>
        <span className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1.5"><i className="size-1.5 rounded-full bg-[#c8a45c]" /> Swap 1</span>
          <span className="flex items-center gap-1.5"><i className="size-1.5 rounded-full bg-[#2f93a4]" /> Swap 2</span>
          <span className="flex items-center gap-1.5"><i className="size-1.5 rounded-full bg-[#7c63c9]" /> You achieve</span>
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
          {arcs.map((arc) => {
            const path = curve(arc.from.point, arc.to.point, arc.key === "achieve" ? -1 : 1);
            const id = `${uid}-${arc.key}`;
            return (
              <g key={arc.key}>
                <motion.path
                  id={id}
                  d={path}
                  fill="none"
                  stroke={arc.color}
                  strokeWidth={0.7}
                  strokeLinecap="round"
                  strokeDasharray={arc.dashed ? "1.3 1.4" : undefined}
                  filter={`url(#map-glow-${uid})`}
                  initial={{ pathLength: 0, opacity: 0.4 }}
                  animate={{ pathLength: [0, 1, 1, 0], opacity: [0.4, 1, 0.9, 0.2] }}
                  transition={{ duration: 4.2, times: [0, 0.34, 0.7, 1], delay: arc.delay, repeat: Infinity, ease: "easeInOut" }}
                />
                <circle r="0.85" fill={arc.color} filter={`url(#map-glow-${uid})`}>
                  <animateMotion dur="2.8s" begin={`${arc.delay}s`} repeatCount="indefinite">
                    <mpath href={`#${id}`} />
                  </animateMotion>
                </circle>
              </g>
            );
          })}
        </svg>
        {data.items.map((item) => {
          const left = ((item.point.x - data.vb.x) / data.vb.w) * 100;
          const top = ((item.point.y - data.vb.y) / data.vb.h) * 100;
          return (
            <div
              key={item.key}
              className="absolute z-10 -translate-x-1/2 translate-y-2 rounded-lg border border-black/10 bg-white/90 px-2 py-1 shadow-sm backdrop-blur dark:border-white/15 dark:bg-neutral-900/90"
              style={{ left: `${Math.min(90, Math.max(10, left))}%`, top: `${Math.min(88, Math.max(6, top))}%` }}
            >
              <span className="block whitespace-nowrap text-[9px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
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
