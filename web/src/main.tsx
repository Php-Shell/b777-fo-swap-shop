import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { GlassButton } from "../../glass/liquid-glass/glass-button";
import { GlassCard } from "../../glass/liquid-glass/glass-card";
import { GlassTabs, type GlassTabOption } from "../../glass/liquid-glass/glass-tabs";

type User = { displayName?: string | null; username?: string | null; role?: string | null } | null;
type Billing = { marketLocked?: boolean; [key: string]: unknown } | null;
type Session = { user: User; account?: { displayName?: string | null } | null; csrfToken?: string | null; billing?: Billing };
type Departure = { time: string; confidence: string } | null;
type Match = {
  dateFit?: boolean;
  dateFitStatus?: string;
  reciprocalFit?: boolean;
  reciprocalFitStatus?: string;
  verdict?: string;
} | null;
type Offer = {
  offerId?: number;
  dutyCode?: string | null;
  route?: string | null;
  routeCodes?: string[];
  startDate?: string | null;
  endDate?: string | null;
  continent?: string | null;
  continents?: string[];
  category?: string | null;
  tripKind?: string | null;
  compensation?: boolean;
  departure?: Departure;
  times?: string[];
  wantedText?: string | null;
  conditionsText?: string | null;
  posterNote?: string | null;
  staffIdMasked?: string | null;
  flightDisplay?: string | null;
  postedAt?: string | null;
  freshness?: string | null;
  match?: Match;
};
type Market = { offers?: Offer[]; total?: number; locked?: boolean; lockedCount?: number; teaser?: Offer[]; billing?: Billing };
type Watch = {
  id: string;
  route?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  compensation?: boolean;
  createdAt?: string;
};

const TABS: GlassTabOption<string>[] = [
  { value: "market", label: "Market" },
  { value: "roster", label: "My roster" },
  { value: "settings", label: "Settings" }
];

const CONTINENTS = ["Europe", "Americas", "Asia", "Africa", "Oceania"];

let csrfToken: string | null = null;

async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = options.method || "GET";
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET" && csrfToken) headers["X-CSRF-Token"] = csrfToken;
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });
  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    const code = (payload as { error?: string } | null)?.error || `http_${response.status}`;
    const error = new Error(code) as Error & { status?: number; payload?: unknown };
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload as T;
}

function shortDate(iso?: string | null) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || "";
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC"
  });
}

function formatRange(start?: string | null, end?: string | null) {
  const a = shortDate(start);
  const b = shortDate(end);
  if (!a) return "";
  if (!b || b === a) return a;
  return `${a} – ${b}`;
}

function isoToday() {
  return new Date().toISOString().slice(0, 10);
}

const DEMO_SESSION: Session = { user: { displayName: "Demo crew" }, account: null };
const DEMO_OFFERS: Offer[] = [
  {
    offerId: 1,
    dutyCode: "772",
    route: "DXB–CPT",
    routeCodes: ["DXB", "CPT"],
    startDate: "2026-12-15",
    endDate: "2026-12-18",
    continent: "Africa",
    continents: ["Africa"],
    departure: { time: "09:10", confidence: "exact" },
    compensation: true,
    wantedText: "Looking for a Europe turnaround.",
    conditionsText: "Same fleet preferred."
  },
  {
    offerId: 2,
    dutyCode: "516",
    route: "DXB–DEL",
    routeCodes: ["DXB", "DEL"],
    startDate: "2026-12-20",
    endDate: "2026-12-21",
    continent: "Asia",
    continents: ["Asia"],
    departure: { time: "02:40", confidence: "exact" }
  },
  {
    offerId: 3,
    dutyCode: "204",
    route: "BCN–MEX–BCN",
    routeCodes: ["BCN", "MEX", "BCN"],
    startDate: "2026-12-24",
    endDate: "2026-12-27",
    continent: "Europe",
    continents: ["Europe", "Americas"],
    compensation: true,
    wantedText: "Anything to South America in January."
  }
];
const DEMO_MARKET: Market = { total: DEMO_OFFERS.length, offers: DEMO_OFFERS };

const ToastContext = createContext<(message: string) => void>(() => {});

function Toasts({ items, onDone }: { items: { id: number; message: string }[]; onDone: (id: number) => void }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4">
      {items.map((item) => (
        <ToastItem key={item.id} item={item} onDone={onDone} />
      ))}
    </div>
  );
}

function ToastItem({ item, onDone }: { item: { id: number; message: string }; onDone: (id: number) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDone(item.id), 3200);
    return () => window.clearTimeout(timer);
  }, [item.id, onDone]);
  return (
    <GlassCard className="pointer-events-auto w-full max-w-sm px-4 py-3 text-sm font-medium text-neutral-900 dark:text-white">
      {item.message}
    </GlassCard>
  );
}

function useSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    api<Session>("/api/session")
      .then((data) => {
        if (!alive) return;
        csrfToken = data.csrfToken || null;
        setSession(data);
      })
      .catch(() => {
        if (alive) setError(true);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  return { session, loading, error };
}

function useMarket(enabled: boolean, demo: boolean) {
  const [data, setData] = useState<Market | null>(demo ? DEMO_MARKET : null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(() => {
    if (!enabled || demo) return;
    setLoading(true);
    api<Market>("/api/market")
      .then((payload) => setData(payload))
      .catch(() => setData({ offers: [] }))
      .finally(() => setLoading(false));
  }, [enabled, demo]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, loading, reload: load };
}

function useWatchlist(enabled: boolean, demo: boolean) {
  const [watches, setWatches] = useState<Watch[]>([]);
  const load = useCallback(() => {
    if (!enabled || demo) return;
    api<{ watches: Watch[] }>("/api/watchlist")
      .then((payload) => setWatches(payload.watches || []))
      .catch(() => setWatches([]));
  }, [enabled, demo]);
  useEffect(() => {
    load();
  }, [load]);

  const add = useCallback(
    async (input: Partial<Watch>) => {
      if (demo) {
        setWatches((prev) => [...prev, { id: `demo-${Date.now()}`, ...input }]);
        return;
      }
      await api<{ watch: Watch }>("/api/watchlist", { method: "POST", body: input });
      load();
    },
    [demo, load]
  );

  const remove = useCallback(
    async (id: string) => {
      if (demo) {
        setWatches((prev) => prev.filter((watch) => watch.id !== id));
        return;
      }
      await api(`/api/watchlist/${encodeURIComponent(id)}`, { method: "DELETE" });
      load();
    },
    [demo, load]
  );

  return { watches, add, remove, reload: load };
}

function StatPill({ children, tone }: { children: ReactNode; tone?: "paid" | "fit" | "soft" }) {
  const toneClass =
    tone === "paid"
      ? "bg-amber-400/25 text-amber-900 dark:text-amber-100"
      : tone === "fit"
        ? "bg-emerald-400/20 text-emerald-900 dark:text-emerald-100"
        : "bg-black/[0.05] text-neutral-800 dark:bg-white/10 dark:text-neutral-100";
  return <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${toneClass}`}>{children}</span>;
}

function watchCode(offer: Offer): string | null {
  const codes = (offer.routeCodes || []).filter((code) => /^[A-Z]{3}$/.test(code));
  if (!codes.length) return null;
  const first = codes[0];
  const destination = [...codes].reverse().find((code) => code !== first);
  return destination || first;
}

function OfferCard({ offer, onOpen, onWatch }: { offer: Offer; onOpen?: () => void; onWatch?: () => void }) {
  const title = offer.dutyCode || offer.route || "Swap";
  const date = formatRange(offer.startDate, offer.endDate);
  const departure = offer.departure?.confidence === "exact" ? offer.departure.time : null;
  return (
    <GlassCard className="flex w-full flex-col gap-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-2xl font-bold tracking-tight text-neutral-900 dark:text-white">{title}</div>
          {offer.route && (
            <div className="mt-0.5 truncate text-sm font-medium text-neutral-600 dark:text-neutral-300">{offer.route}</div>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          {onWatch && (
            <GlassButton size="sm" onClick={onWatch}>
              Watch
            </GlassButton>
          )}
          {onOpen && (
            <GlassButton size="sm" onClick={onOpen}>
              View
            </GlassButton>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm text-neutral-700 dark:text-neutral-300">
        {date && <span className="font-semibold">{date}</span>}
        {departure && <StatPill tone="soft">STD {departure} L</StatPill>}
        {offer.compensation && <StatPill tone="paid">Paid</StatPill>}
        {offer.continent && <StatPill>{offer.continent}</StatPill>}
        {offer.tripKind && <StatPill>{offer.tripKind.replace(/_/g, " ")}</StatPill>}
      </div>
    </GlassCard>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-neutral-600 dark:text-neutral-300">
      <span>{label}</span>
      {children}
    </label>
  );
}

const inputClass =
  "w-full rounded-xl border border-white/60 bg-white/60 px-3 py-2 text-sm font-medium text-neutral-900 shadow-sm outline-none backdrop-blur placeholder:text-neutral-500 focus:border-neutral-400 dark:border-white/10 dark:bg-white/10 dark:text-white dark:placeholder:text-neutral-400";

function MarketView({ demo }: { demo: boolean }) {
  const notify = useContext(ToastContext);
  const { data, loading, reload } = useMarket(true, demo);
  const { watches, add, remove } = useWatchlist(true, demo);
  const [destination, setDestination] = useState("");
  const [date, setDate] = useState("");
  const [continent, setContinent] = useState("");
  const [sort, setSort] = useState("newest");
  const [paidOnly, setPaidOnly] = useState(false);
  const [showWatchForm, setShowWatchForm] = useState(false);
  const [watchRoute, setWatchRoute] = useState("");
  const [watchStart, setWatchStart] = useState("");
  const [watchEnd, setWatchEnd] = useState("");
  const [detailId, setDetailId] = useState<number | null>(() => {
    const id = Number(new URLSearchParams(location.search).get("offer"));
    return Number.isFinite(id) && id > 0 ? id : null;
  });

  const offers = useMemo(() => {
    const list = [...(data?.offers || [])];
    const query = destination.trim().toUpperCase();
    const filtered = list.filter((offer) => {
      if (query) {
        const codes = offer.routeCodes || [];
        const inCodes = codes.some((code) => code.toUpperCase().includes(query));
        const inRoute = String(offer.route || "").toUpperCase().includes(query);
        if (!inCodes && !inRoute) return false;
      }
      if (date && offer.startDate && offer.endDate) {
        if (date < offer.startDate || date > offer.endDate) return false;
      }
      if (continent) {
        const continents = offer.continents || (offer.continent ? [offer.continent] : []);
        if (!continents.includes(continent)) return false;
      }
      if (paidOnly && !offer.compensation) return false;
      return true;
    });
    filtered.sort((a, b) => {
      if (sort === "soonest") return String(a.startDate || "").localeCompare(String(b.startDate || ""));
      if (sort === "route") return String(a.route || "").localeCompare(String(b.route || ""));
      return String(b.freshness || b.postedAt || "").localeCompare(String(a.freshness || a.postedAt || ""));
    });
    return filtered;
  }, [data, destination, date, continent, paidOnly, sort]);

  const total = data?.total ?? offers.length;

  const addWatch = async () => {
    try {
      await add({
        route: watchRoute.trim().toUpperCase() || null,
        startDate: watchStart || null,
        endDate: watchEnd || null,
        compensation: paidOnly
      });
      setWatchRoute("");
      setWatchStart("");
      setWatchEnd("");
      setShowWatchForm(false);
      notify("Watch saved.");
    } catch (error) {
      const code = (error as Error).message;
      notify(code === "membership_required" ? "A membership is needed for alerts." : "Could not save the watch.");
    }
  };

  return (
    <section className="flex flex-col gap-4">
      <GlassCard className="p-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Field label="Route / airport">
            <input className={inputClass} value={destination} onChange={(event) => setDestination(event.target.value)} placeholder="CPT, DXB…" />
          </Field>
          <Field label="On date">
            <input className={inputClass} type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </Field>
          <Field label="Continent">
            <select className={inputClass} value={continent} onChange={(event) => setContinent(event.target.value)}>
              <option value="">All</option>
              {CONTINENTS.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Sort">
            <select className={inputClass} value={sort} onChange={(event) => setSort(event.target.value)}>
              <option value="newest">Newest</option>
              <option value="soonest">Soonest</option>
              <option value="route">Route</option>
            </select>
          </Field>
          <Field label="Compensation">
            <button
              type="button"
              onClick={() => setPaidOnly((value) => !value)}
              className={`h-[38px] rounded-xl border px-3 text-sm font-semibold ${
                paidOnly
                  ? "border-amber-400/60 bg-amber-400/25 text-amber-900 dark:text-amber-100"
                  : inputClass
              }`}
            >
              {paidOnly ? "Paid only" : "Any"}
            </button>
          </Field>
          <Field label=" ">
            <button
              type="button"
              onClick={() => {
                setDestination("");
                setDate("");
                setContinent("");
                setSort("newest");
                setPaidOnly(false);
              }}
              className={`h-[38px] ${inputClass}`}
            >
              Reset
            </button>
          </Field>
        </div>
      </GlassCard>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
          {loading ? "Loading current swaps…" : `${total} current swap${total === 1 ? "" : "s"}`}
        </div>
        <div className="flex gap-2">
          <GlassButton size="sm" onClick={() => setShowWatchForm((value) => !value)}>
            {showWatchForm ? "Close watch" : "New watch"}
          </GlassButton>
          <GlassButton size="sm" onClick={reload}>
            Refresh
          </GlassButton>
        </div>
      </div>

      {data?.locked && (
        <GlassCard className="p-4 text-sm text-neutral-700 dark:text-neutral-300">
          Membership needed to see every swap. Showing a preview.
        </GlassCard>
      )}

      {(showWatchForm || watches.length > 0) && (
        <GlassCard className="flex flex-col gap-3 p-4">
          <div className="flex items-center justify-between">
            <div className="text-sm font-semibold text-neutral-800 dark:text-white">Watchlist</div>
            <span className="text-xs text-neutral-500 dark:text-neutral-400">{watches.length} saved</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {watches.map((watch) => (
              <span
                key={watch.id}
                className="flex items-center gap-2 rounded-full bg-black/[0.05] px-3 py-1 text-xs font-semibold text-neutral-800 dark:bg-white/10 dark:text-neutral-100"
              >
                {watch.route || "Any route"}
                {watch.startDate ? ` · ${shortDate(watch.startDate)}` : ""}
                {watch.compensation ? " · Paid" : ""}
                <button type="button" className="text-neutral-500 hover:text-red-600" onClick={() => remove(watch.id)}>
                  ×
                </button>
              </span>
            ))}
            {watches.length === 0 && <span className="text-xs text-neutral-500 dark:text-neutral-400">No watches yet.</span>}
          </div>
          {showWatchForm && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field label="Route">
                <input className={inputClass} value={watchRoute} onChange={(event) => setWatchRoute(event.target.value)} placeholder="CPT" />
              </Field>
              <Field label="From">
                <input className={inputClass} type="date" value={watchStart} onChange={(event) => setWatchStart(event.target.value)} />
              </Field>
              <Field label="To">
                <input className={inputClass} type="date" value={watchEnd} onChange={(event) => setWatchEnd(event.target.value)} />
              </Field>
              <Field label=" ">
                <GlassButton size="sm" onClick={addWatch}>
                  Add watch
                </GlassButton>
              </Field>
            </div>
          )}
        </GlassCard>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {offers.slice(0, 40).map((offer, index) => (
          <OfferCard
            key={offer.offerId ?? `offer-${index}`}
            offer={offer}
            onOpen={offer.offerId ? () => setDetailId(offer.offerId as number) : undefined}
            onWatch={() => {
              add({ route: watchCode(offer), startDate: offer.startDate, endDate: offer.endDate, compensation: offer.compensation })
                .then(() => notify("Watch saved."))
                .catch(() => notify("Could not save the watch."));
            }}
          />
        ))}
      </div>
      {!loading && offers.length === 0 && (
        <GlassCard className="p-6 text-sm text-neutral-700 dark:text-neutral-300">No swaps match these filters.</GlassCard>
      )}

      {detailId && <OfferDetailModal offerId={detailId} demo={demo} onClose={() => setDetailId(null)} />}
    </section>
  );
}

function OfferDetailModal({ offerId, demo, onClose }: { offerId: number; demo: boolean; onClose: () => void }) {
  const notify = useContext(ToastContext);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    const done = (value: Offer | null) => {
      if (alive) {
        setOffer(value);
        setLoading(false);
      }
    };
    if (demo) {
      done(DEMO_OFFERS.find((item) => item.offerId === offerId) || null);
    } else {
      api<{ offer: Offer }>(`/api/offers/${offerId}`)
        .then((payload) => done(payload.offer))
        .catch(() => done(null));
    }
    return () => {
      alive = false;
    };
  }, [offerId, demo]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-0 backdrop-blur-sm sm:items-center sm:p-6" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto" onClick={(event) => event.stopPropagation()}>
        <GlassCard className="flex flex-col gap-4 p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-2xl font-bold tracking-tight text-neutral-900 dark:text-white">
                {offer ? offer.dutyCode || offer.route || "Swap" : "Loading…"}
              </div>
              {offer?.route && <div className="mt-0.5 text-sm font-medium text-neutral-600 dark:text-neutral-300">{offer.route}</div>}
            </div>
            <GlassButton size="sm" onClick={onClose}>
              Close
            </GlassButton>
          </div>
          {loading && <div className="text-sm text-neutral-600 dark:text-neutral-300">Loading details…</div>}
          {!loading && !offer && <div className="text-sm text-neutral-600 dark:text-neutral-300">This swap is no longer available.</div>}
          {offer && (
            <div className="flex flex-col gap-3 text-sm text-neutral-700 dark:text-neutral-300">
              <div className="flex flex-wrap gap-2">
                <StatPill tone="soft">{formatRange(offer.startDate, offer.endDate) || "Dates unknown"}</StatPill>
                {offer.departure?.confidence === "exact" && <StatPill tone="soft">STD {offer.departure.time} L</StatPill>}
                {offer.compensation && <StatPill tone="paid">Paid</StatPill>}
                {(offer.continents || (offer.continent ? [offer.continent] : [])).map((name) => (
                  <StatPill key={name}>{name}</StatPill>
                ))}
              </div>
              {offer.wantedText && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">Wanted</div>
                  <p className="mt-1">{offer.wantedText}</p>
                </div>
              )}
              {offer.conditionsText && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">Conditions</div>
                  <p className="mt-1">{offer.conditionsText}</p>
                </div>
              )}
              {offer.posterNote && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">Note</div>
                  <p className="mt-1">{offer.posterNote}</p>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-neutral-500 dark:text-neutral-400">Poster {offer.staffIdMasked || "hidden"}</span>
              </div>
              <p className="text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                Informational only. Verify dates, duty codes and approvals with the operator and your airline. This tool never approves a swap.
              </p>
              <div className="flex justify-end">
                <GlassButton
                  onClick={() => {
                    api("/api/watchlist", {
                      method: "POST",
                      body: { route: watchCode(offer), startDate: offer.startDate, endDate: offer.endDate, compensation: offer.compensation }
                    })
                      .then(() => notify("Watch saved."))
                      .catch(() => notify("Could not save the watch."));
                  }}
                >
                  Watch this route
                </GlassButton>
              </div>
            </div>
          )}
        </GlassCard>
      </div>
    </div>
  );
}

function SignedOut() {
  return (
    <GlassCard className="mx-auto w-full max-w-md p-8 text-center">
      <div className="text-xl font-semibold text-neutral-900 dark:text-white">Sign in to CrewSouk</div>
      <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-300">
        This is the new glass interface. Sign in from the main app, then come back here.
      </p>
      <div className="mt-5 flex justify-center">
        <a href="/">
          <GlassButton>Open the main app</GlassButton>
        </a>
      </div>
    </GlassCard>
  );
}

function App() {
  const demo = new URLSearchParams(location.search).has("demo");
  const { session, loading, error } = useSession();
  const [tab, setTab] = useState<string>(() => {
    const hash = location.hash.replace("#", "");
    return hash === "roster" || hash === "settings" ? hash : "market";
  });
  const [toasts, setToasts] = useState<{ id: number; message: string }[]>([]);
  const notify = useCallback((message: string) => {
    setToasts((prev) => [...prev.slice(-2), { id: Date.now() + Math.random(), message }]);
  }, []);
  const removeToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);
  const effective = demo ? DEMO_SESSION : session;
  const user = effective?.user || null;

  return (
    <ToastContext.Provider value={notify}>
      <div className="app-bg min-h-screen">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
          <header className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="grid size-11 place-items-center rounded-2xl bg-neutral-900 text-sm font-bold text-white shadow-lg">CS</div>
              <div>
                <div className="text-lg font-bold tracking-tight text-neutral-900 dark:text-white">CrewSouk</div>
                <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">Glass interface</div>
              </div>
            </div>
            {user && (
              <div className="rounded-full bg-white/60 px-3.5 py-1.5 text-sm font-semibold text-neutral-800 shadow-sm ring-1 ring-white/60 backdrop-blur dark:bg-white/10 dark:text-white dark:ring-white/10">
                {user.displayName || user.username || "Crew"}
              </div>
            )}
          </header>

          <div className="flex justify-center">
            <GlassTabs
              aria-label="Sections"
              value={tab}
              onValueChange={(value) => {
                setTab(value);
                history.replaceState(null, "", `#${value}`);
              }}
              options={TABS}
              size="lg"
            />
          </div>

          {demo && (
            <div className="text-center text-xs font-medium text-neutral-500 dark:text-neutral-400">Design preview — sample data</div>
          )}

          {loading && !demo ? (
            <GlassCard className="p-6 text-sm text-neutral-700 dark:text-neutral-300">Loading…</GlassCard>
          ) : error && !demo ? (
            <GlassCard className="p-6 text-sm text-red-700 dark:text-red-300">Couldn’t reach the API. Open the main app first.</GlassCard>
          ) : !user ? (
            <SignedOut />
          ) : tab === "market" ? (
            <MarketView demo={demo} />
          ) : (
            <GlassCard className="p-8 text-center text-sm text-neutral-700 dark:text-neutral-300">
              {tab === "roster" ? "Roster view is being migrated." : "Settings view is being migrated."}
            </GlassCard>
          )}

          <footer className="pt-4 text-center text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-500">
            Matches are informational only. CrewSouk never approves a swap or assesses legality, rest, qualification, or airline approval.
          </footer>
        </div>
        <Toasts items={toasts} onDone={removeToast} />
      </div>
    </ToastContext.Provider>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(<App />);
