import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import DottedMap from "dotted-map";
import { motion } from "framer-motion";

import { AIRPORT_COORDS } from "./airportCoords";

const BASE_CODES = new Set(["DXB", "DWC"]);
const SWAP_1 = "#c8a45c";
const SWAP_2 = "#2f93a4";
const TARGET = "#7c63c9";
const STEP_MS = 5000;
const VIEW_DELAY_MS = 700;
const INTRO_MS = 1000;
const FADE_MS = 600;
const RECAP_MS = 4000;
const MIN_CAMERA_HEIGHT = 16;
const MAX_CAMERA_HEIGHT = 28;

type Phase = "idle" | "intro" | "fade" | "playing" | "recap";

function routeCodes(duty: any): string[] {
  return (duty?.routeCodes || [])
    .map((code: any) => String(code).toUpperCase())
    .filter((code) => /^[A-Z]{3}$/.test(code));
}

function baseCode(duty: any) {
  const codes = routeCodes(duty);
  const found = codes.find((code) => BASE_CODES.has(code));
  if (found) return found;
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

function greatCircle(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function turnaroundCode(duty: any, codes: string[]) {
  const baseCoord = AIRPORT_COORDS[baseCode(duty)];
  let best = codes.find((code) => !BASE_CODES.has(code)) || codes[codes.length - 1] || baseCode(duty);
  let bestDistance = -1;
  for (const code of codes) {
    if (BASE_CODES.has(code)) continue;
    const coord = AIRPORT_COORDS[code];
    if (!coord || !baseCoord) continue;
    const d = greatCircle(baseCoord, coord);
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
  let path = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const length = Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1);
    const lift = Math.min(Math.max(length * 0.12, 1), 9) * side;
    path += ` Q ${((a.x + b.x) / 2).toFixed(2)} ${((a.y + b.y) / 2 - lift).toFixed(2)} ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
  }
  return path;
}

function cameraFor(points: { x: number; y: number }[], aspect: number) {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const pad = 2.5;
  const safeAspect = Math.max(aspect, 0.6);
  const needHeight = Math.max(maxY - minY + pad * 2, (maxX - minX + pad * 2) / safeAspect);
  if (needHeight <= MAX_CAMERA_HEIGHT) {
    return {
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      height: Math.max(MIN_CAMERA_HEIGHT, needHeight),
      pan: false
    };
  }
  return { cx: 0, cy: 0, height: MAX_CAMERA_HEIGHT, pan: true };
}

export function ChainsWorldMap({ chain }: { chain: any }) {
  const [dark, setDark] = useState(
    () => typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "dark"
  );
  const [phase, setPhase] = useState<Phase>("idle");
  const [activeStep, setActiveStep] = useState(0);
  const [aspect, setAspect] = useState(1.9);
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const svgRef = useRef<SVGSVGElement | null>(null);
  const pathRef = useRef<SVGPathElement | null>(null);
  const chevronRef = useRef<SVGGElement | null>(null);
  const targetRef = useRef<SVGGElement | null>(null);
  const stepBubbleRef = useRef<HTMLDivElement | null>(null);
  const mapWrapRef = useRef<HTMLDivElement | null>(null);
  const aspectRef = useRef(1.9);
  const stepStartRef = useRef(0);
  const advanceRef = useRef(false);
  const timersRef = useRef<number[]>([]);

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((timer) => window.clearTimeout(timer));
    timersRef.current = [];
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const observer = new MutationObserver(() => {
      setDark(document.documentElement.getAttribute("data-theme") === "dark");
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  const beginSequence = useCallback(() => {
    clearTimers();
    setActiveStep(0);
    setPhase("intro");
    timersRef.current.push(window.setTimeout(() => setPhase("fade"), VIEW_DELAY_MS + INTRO_MS));
    timersRef.current.push(
      window.setTimeout(() => {
        setPhase("playing");
        stepStartRef.current = performance.now();
      }, VIEW_DELAY_MS + INTRO_MS + FADE_MS)
    );
  }, [clearTimers]);

  useEffect(() => {
    const el = mapWrapRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            beginSequence();
          } else {
            clearTimers();
            setPhase("idle");
          }
        }
      },
      { threshold: 0.35 }
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      clearTimers();
    };
  }, [beginSequence, clearTimers]);

  useEffect(() => {
    if (phase !== "recap") return;
    const timer = window.setTimeout(() => {
      setActiveStep(0);
      stepStartRef.current = performance.now();
      setPhase("playing");
    }, RECAP_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  useEffect(() => {
    const el = mapWrapRef.current;
    if (!el) return;
    const update = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (width && height) {
        aspectRef.current = width / height;
        setAspect(width / height);
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const mapImage = useMemo(() => {
    const map = new DottedMap({ height: 100, grid: "diagonal" });
    const svg = map.getSVG({
      radius: 0.2,
      color: dark ? "#ffffff40" : "#0a2d361a",
      shape: "circle",
      backgroundColor: "transparent"
    });
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }, [dark]);

  const data = useMemo(() => {
    const duties = [
      { key: "original", label: "You", duty: chain.original },
      { key: "bridge", label: "P1", duty: chain.bridge },
      { key: "target", label: "P2", duty: chain.target }
    ];
    const prepared = duties.map((entry) => {
      const codes = routeSequence(entry.duty);
      return { ...entry, codes, turnaround: turnaroundCode(entry.duty, codes) };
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
      { key: "s1give", color: SWAP_1, dashed: true, side: -1, points: original.points, codes: original.codes, city: original.turnaround, duty: original.duty, person: original.label, label: "Swap 1 · give" },
      { key: "s1get", color: SWAP_1, dashed: false, side: 1, points: [...bridge.points].reverse(), codes: bridge.codes, city: bridge.turnaround, duty: bridge.duty, person: bridge.label, label: "Swap 1 · get" },
      { key: "s2give", color: SWAP_2, dashed: true, side: -1, points: bridge.points, codes: bridge.codes, city: bridge.turnaround, duty: bridge.duty, person: bridge.label, label: "Swap 2 · give" },
      { key: "s2get", color: SWAP_2, dashed: false, side: 1, points: [...target.points].reverse(), codes: target.codes, city: target.turnaround, duty: target.duty, person: target.label, label: "Swap 2 · get" }
    ];
    const baseCodes = [...new Set(prepared.flatMap((entry) => entry.codes.filter((code) => BASE_CODES.has(code))))];
    const bases = baseCodes.map((code) => ({ code, point: pin(code) }));
    const targetPoint = target.turnaroundPoint;
    const airportDots = [...pins.entries()].map(([code, point]) => ({ code, point }));
    const turnarounds = routeData.map((entry) => ({
      key: entry.key,
      code: entry.turnaround,
      point: entry.turnaroundPoint,
      duty: entry.duty
    }));
    return { trips, bases, airportDots, turnarounds, targetPoint };
  }, [chain]);

  const activeTrip = data?.trips[(activeStep % (data?.trips.length || 1))] || null;

  useEffect(() => {
    if (!data || !activeTrip) return;
    advanceRef.current = false;
    let raf = 0;
    const animate = (now: number) => {
      const playable = phase === "playing" || phase === "fade";
      const path = pathRef.current;
      const svg = svgRef.current;
      if (playable && path && svg) {
        const length = path.getTotalLength();
        const progress = phase === "fade" ? 0 : Math.min((now - stepStartRef.current) / STEP_MS, 1);
        const distance = progress * length;
        const point = path.getPointAtLength(distance);
        const ahead = path.getPointAtLength(Math.min(length, distance + 0.8));
        const angle = (Math.atan2(ahead.y - point.y, ahead.x - point.x) * 180) / Math.PI;
        const camera = cameraFor(activeTrip.points, aspectRef.current || 1.9);
        const scale = camera.height / MAX_CAMERA_HEIGHT;
        const width = camera.height * (aspectRef.current || 1.9);
        const vbX = (camera.pan ? point.x : camera.cx) - width / 2;
        const vbY = (camera.pan ? point.y : camera.cy) - camera.height / 2;
        if (chevronRef.current) {
          chevronRef.current.setAttribute(
            "transform",
            `translate(${point.x.toFixed(2)} ${point.y.toFixed(2)}) rotate(${angle.toFixed(1)}) scale(${scale.toFixed(3)})`
          );
        }
        if (targetRef.current) {
          targetRef.current.setAttribute(
            "transform",
            `translate(${data.targetPoint.x.toFixed(2)} ${data.targetPoint.y.toFixed(2)}) scale(${scale.toFixed(3)})`
          );
        }
        if (stepBubbleRef.current) {
          const bx = ((point.x - vbX) / width) * 100;
          const by = ((point.y - vbY) / camera.height) * 100;
          stepBubbleRef.current.style.left = `${Math.min(90, Math.max(10, bx))}%`;
          stepBubbleRef.current.style.top = `${Math.min(86, Math.max(14, by))}%`;
        }
        svg.querySelectorAll<SVGGElement>("[data-airport-label]").forEach((node) => {
          const x = Number(node.getAttribute("data-x"));
          const y = Number(node.getAttribute("data-y"));
          node.setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${scale.toFixed(3)})`);
        });
        svg.setAttribute(
          "viewBox",
          `${vbX.toFixed(2)} ${vbY.toFixed(2)} ${width.toFixed(2)} ${camera.height}`
        );
        if (phase === "playing" && progress >= 1 && !advanceRef.current) {
          advanceRef.current = true;
          if (activeStep < data.trips.length - 1) {
            setActiveStep((step) => step + 1);
            stepStartRef.current = now;
          } else {
            setPhase("recap");
          }
        }
      }
      raf = requestAnimationFrame(animate);
    };
    raf = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(raf);
  }, [phase, activeStep, activeTrip, data, aspect]);

  if (!data || !activeTrip) {
    return (
      <div className="rounded-xl border border-dashed border-black/10 px-3 py-2 text-[10px] text-neutral-500 dark:border-white/10 dark:text-neutral-400">
        Route map preview unavailable for these airports.
      </div>
    );
  }

  const isTarget = activeTrip.key === "s2get";
  const activeCodes = new Set(activeTrip.codes || []);
  const targetTurn = data.turnarounds.find((item) => item.key === "target");
  const targetActive = Boolean(targetTurn && activeCodes.has(targetTurn.code));
  const path = curvePath(activeTrip.points, activeTrip.side);
  const pathId = `${uid}-active`;
  const stepDirection = activeTrip.key.endsWith("give") ? "Give" : "Get";
  const stepStaff = activeTrip.key.startsWith("s1") ? staffOf(chain.bridge) : staffOf(chain.target);
  const originalCity = data.trips[0].city;
  const bridgeCity = data.trips[1].city;
  const targetCity = data.trips[3].city;
  const p1Staff = staffOf(chain.bridge);
  const p2Staff = staffOf(chain.target);
  const mapVisible = phase === "fade" || phase === "playing" || phase === "recap";

  return (
    <div data-phase={phase} className="flex h-[26rem] flex-col overflow-hidden rounded-2xl border border-black/10 bg-white/40 dark:border-white/10 dark:bg-white/[0.04] sm:h-[30rem]">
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
      <div ref={mapWrapRef} className="relative min-h-0 flex-1">
        <svg
          ref={svgRef}
          viewBox="0 0 198 100"
          preserveAspectRatio="xMidYMid slice"
          className={`absolute inset-0 h-full w-full transition-opacity duration-500 ${mapVisible ? "opacity-100" : "opacity-0"}`}
          aria-hidden="true"
        >
          <defs>
            <filter id={`map-glow-${uid}`} x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="0.3" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <image href={mapImage} x="0" y="0" width="198" height="100" preserveAspectRatio="none" />
          <g key={`active-${activeStep}`}>
            <motion.path
              id={pathId}
              ref={pathRef}
              d={path}
              fill="none"
              stroke={activeTrip.color}
              strokeWidth={0.42}
              strokeLinecap="round"
              strokeDasharray={activeTrip.dashed ? "1.2 1.4" : undefined}
              filter={`url(#map-glow-${uid})`}
              initial={{ pathLength: 0, opacity: 0.3 }}
              animate={mapVisible ? { pathLength: 1, opacity: 1 } : { pathLength: 0, opacity: 0 }}
              transition={{ duration: phase === "fade" ? 0.8 : 1.2, ease: "easeInOut" }}
            />
          </g>
          {data.turnarounds.filter((item) => item.key !== "target").map((item) => {
            const active = activeCodes.has(item.code);
            return (
              <circle
                key={`turn-${item.key}`}
                cx={item.point.x}
                cy={item.point.y}
                r={active ? 0.6 : 0.45}
                fill={active ? activeTrip.color : item.key === "original" ? SWAP_1 : SWAP_2}
                opacity={active ? 1 : 0.22}
              />
            );
          })}
          {data.bases.map((base) => (
            <g key={`base-${base.code}`}>
              <circle cx={base.point.x} cy={base.point.y} r="0.62" fill={dark ? "#e7c77c" : "#8a6a1f"} />
              <circle cx={base.point.x} cy={base.point.y} r="1.4" fill="none" stroke={dark ? "#e7c77c" : "#8a6a1f"} strokeWidth="0.18" opacity="0.45" />
            </g>
          ))}
          <g ref={targetRef} opacity={targetActive ? 1 : 0.3} transform={`translate(${data.targetPoint.x} ${data.targetPoint.y})`}>
            <circle cx="0" cy="0" r={isTarget ? 0.72 : 0.4} fill={isTarget ? TARGET : dark ? "#cbd5e1" : "#64748b"} opacity={isTarget ? 1 : 0.6} />
            {isTarget && (
              <g>
                <circle cx="0" cy="0" r="0.9" fill="none" stroke={TARGET} strokeWidth="0.2" opacity="0.8">
                  <animate attributeName="r" values="0.9;2.4;0.9" dur="2.6s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.7;0;0.7" dur="2.6s" repeatCount="indefinite" />
                </circle>
                <circle cx="0" cy="0" r="0.9" fill="none" stroke={TARGET} strokeWidth="0.16" opacity="0.5">
                  <animate attributeName="r" values="0.9;2.4;0.9" dur="2.6s" begin="1.3s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.5;0;0.5" dur="2.6s" begin="1.3s" repeatCount="indefinite" />
                </circle>
                {Array.from({ length: 8 }).map((_, index) => {
                  const angle = (index / 8) * Math.PI * 2;
                  const ux = Math.cos(angle);
                  const uy = Math.sin(angle);
                  const start = 0.25;
                  const len = 0.7;
                  const travel = 2.2;
                  const begin = `${(index * 0.03).toFixed(2)}s`;
                  return (
                    <g key={`spark-${index}`}>
                      <line
                        x1={(ux * start).toFixed(3)}
                        y1={(uy * start).toFixed(3)}
                        x2={(ux * (start + len)).toFixed(3)}
                        y2={(uy * (start + len)).toFixed(3)}
                        stroke={TARGET}
                        strokeWidth="0.16"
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
          <g ref={chevronRef} className={`transition-opacity duration-300 ${phase === "playing" ? "opacity-100" : "opacity-0"}`}>
            <path
              d="M -0.7 -0.5 L 0.7 0 L -0.7 0.5"
              fill="none"
              stroke={activeTrip.color}
              strokeWidth={0.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              filter={`url(#map-glow-${uid})`}
            />
          </g>
          {data.airportDots.map((airport) => {
            const active = activeCodes.has(airport.code);
            return (
              <g
                key={`label-${airport.code}`}
                data-airport-label=""
                data-x={airport.point.x}
                data-y={airport.point.y}
                opacity={active ? 1 : 0.32}
                transform={`translate(${airport.point.x} ${airport.point.y})`}
              >
                <rect x="-1.2" y="-2.85" width="2.4" height="1.45" rx="0.45" fill={dark ? "#0b151d" : "#ffffff"} stroke={active ? activeTrip.color : dark ? "#ffffff33" : "#0a2d3626"} strokeWidth={active ? 0.12 : 0.06} />
                <text x="0" y="-1.82" textAnchor="middle" fontSize="0.8" fontWeight="700" fill={dark ? "#f8fafc" : "#0f3345"}>{airport.code}</text>
              </g>
            );
          })}
        </svg>
        <div
          className={`pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-white/70 backdrop-blur-sm transition-opacity duration-500 dark:bg-neutral-950/70 ${phase === "idle" || phase === "intro" ? "opacity-100" : "opacity-0"}`}
        >
          <div className="chainsv-empty-orbit" aria-hidden="true"><span /><span /><span /></div>
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-neutral-500 dark:text-neutral-400">Mapping your route…</p>
        </div>
        <div
          ref={stepBubbleRef}
          className={`pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-[140%] whitespace-nowrap rounded-full border px-2.5 py-1 text-[9px] font-bold shadow-sm backdrop-blur transition-opacity duration-300 ${phase === "playing" ? "opacity-100" : "opacity-0"} ${isTarget ? "border-[#7c63c9]/60 bg-[#7c63c9]/10 text-[#7c63c9] dark:text-[#c4b5fd]" : "border-black/10 bg-white/90 text-neutral-700 dark:border-white/15 dark:bg-neutral-900/90 dark:text-neutral-200"}`}
          style={{ left: "50%", top: "50%" }}
        >
          Step {activeStep + 1}: {stepDirection} {activeTrip.city} {stepDirection === "Give" ? "to" : "from"} Staff {stepStaff}
        </div>
        {phase === "recap" && (
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="absolute inset-x-3 top-1/2 z-40 -translate-y-1/2"
          >
            <div className="rounded-2xl border border-[#c8a45c]/40 bg-white/95 p-4 shadow-xl backdrop-blur dark:border-[#c8a45c]/30 dark:bg-neutral-900/95">
              <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-neutral-500 dark:text-neutral-400">Plan recap</p>
              <p className="mt-1 text-xs leading-relaxed text-neutral-800 dark:text-neutral-100">
                <strong>Swap 1</strong> — give {originalCity} to P1 (Staff {p1Staff}); get {bridgeCity} from P1.
              </p>
              <p className="mt-1 text-xs leading-relaxed text-neutral-800 dark:text-neutral-100">
                <strong>Swap 2</strong> — give {bridgeCity} to P2 (Staff {p2Staff}); get {targetCity} from P2.
              </p>
              <p className="mt-2 text-xs font-bold text-[#7c63c9] dark:text-[#c4b5fd]">You end with {targetCity}.</p>
            </div>
          </motion.div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/10 px-3 py-2 dark:border-white/10">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="size-2 shrink-0 rounded-full" style={{ background: isTarget ? TARGET : activeTrip.color }} />
          <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: isTarget ? TARGET : activeTrip.color }}>
            {activeTrip.label} · {activeTrip.city}
          </span>
          <span className="text-[10px] font-semibold text-neutral-600 dark:text-neutral-300">
            {activeTrip.person} · Staff {staffOf(activeTrip.duty)}
          </span>
        </div>
        <span className="text-[9px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
          Base {data.bases.map((base) => base.code).join(" / ")}
        </span>
      </div>
    </div>
  );
}
