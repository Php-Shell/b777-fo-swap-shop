import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { GlassButton } from "../../glass/liquid-glass/glass-button";
import { GlassCard } from "../../glass/liquid-glass/glass-card";
import { GlassTabs, type GlassTabOption } from "../../glass/liquid-glass/glass-tabs";

type User = { displayName?: string | null; username?: string | null; role?: string | null } | null;
type Session = { user: User; account?: { displayName?: string | null } | null };
type Departure = { time: string; confidence: string } | null;
type Offer = {
  offerId?: number;
  dutyCode?: string | null;
  route?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  continent?: string | null;
  compensation?: boolean;
  departure?: Departure;
  match?: {
    dateFit?: boolean;
    dateFitStatus?: string;
    reciprocalFit?: boolean;
    reciprocalFitStatus?: string;
    verdict?: string;
  } | null;
};
type Market = { offers?: Offer[]; total?: number; locked?: boolean; lockedCount?: number; teaser?: Offer[] };

const TABS: GlassTabOption<string>[] = [
  { value: "market", label: "Market" },
  { value: "roster", label: "My roster" },
  { value: "settings", label: "Settings" }
];

const DEMO_SESSION: Session = { user: { displayName: "Demo crew" }, account: null };
const DEMO_MARKET: Market = {
  total: 3,
  offers: [
    {
      offerId: 1,
      dutyCode: "772",
      route: "DXB–CPT",
      startDate: "2026-12-15",
      endDate: "2026-12-18",
      continent: "Africa",
      departure: { time: "09:10", confidence: "exact" },
      compensation: true
    },
    {
      offerId: 2,
      dutyCode: "516",
      route: "DXB–DEL",
      startDate: "2026-12-20",
      endDate: "2026-12-21",
      continent: "Asia",
      departure: { time: "02:40", confidence: "exact" }
    },
    {
      offerId: 3,
      dutyCode: "204",
      route: "BCN–MEX–BCN",
      startDate: "2026-12-24",
      endDate: "2026-12-27",
      continent: "Americas",
      compensation: true
    }
  ]
};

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

function useSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/api/session", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("session"))))
      .then((data) => {
        if (alive) setSession(data);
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
    fetch("/api/market", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("market"))))
      .then((payload) => setData(payload))
      .catch(() => setData({ offers: [] }))
      .finally(() => setLoading(false));
  }, [enabled, demo]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, loading, reload: load };
}

function OfferCard({ offer }: { offer: Offer }) {
  const [saved, setSaved] = useState(false);
  const title = offer.dutyCode || offer.route || "Swap";
  const date = formatRange(offer.startDate, offer.endDate);
  const departure = offer.departure?.confidence === "exact" ? offer.departure.time : null;
  return (
    <GlassCard className="flex w-full flex-col gap-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-2xl font-bold tracking-tight text-neutral-900 dark:text-white">{title}</div>
          {offer.route && (
            <div className="mt-0.5 truncate text-sm font-medium text-neutral-600 dark:text-neutral-300">
              {offer.route}
            </div>
          )}
        </div>
        <GlassButton size="sm" onClick={() => setSaved((value) => !value)}>
          {saved ? "Saved" : "Save"}
        </GlassButton>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm text-neutral-700 dark:text-neutral-300">
        {date && <span className="font-semibold">{date}</span>}
        {departure && (
          <span className="rounded-full bg-black/[0.06] px-2.5 py-1 font-semibold tabular-nums text-neutral-900 dark:bg-white/10 dark:text-white">
            STD {departure} L
          </span>
        )}
        {offer.compensation && (
          <span className="rounded-full bg-amber-400/25 px-2.5 py-1 font-semibold text-amber-900 dark:text-amber-100">
            Paid
          </span>
        )}
        {offer.continent && (
          <span className="rounded-full bg-black/[0.05] px-2.5 py-1 dark:bg-white/10">{offer.continent}</span>
        )}
      </div>
    </GlassCard>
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

function MarketView({ demo }: { demo: boolean }) {
  const { data, loading, reload } = useMarket(true, demo);
  const offers = data?.offers || data?.teaser || [];
  const total = data?.total ?? data?.lockedCount ?? offers.length;
  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
          {loading ? "Loading current swaps…" : `${total} current swap${total === 1 ? "" : "s"}`}
        </div>
        <GlassButton size="sm" onClick={reload}>
          Refresh
        </GlassButton>
      </div>
      {data?.locked && (
        <GlassCard className="p-5 text-sm text-neutral-700 dark:text-neutral-300">
          Membership needed to see every swap. Showing a preview.
        </GlassCard>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {offers.slice(0, 30).map((offer, index) => (
          <OfferCard key={offer.offerId ?? `offer-${index}`} offer={offer} />
        ))}
      </div>
      {!loading && offers.length === 0 && (
        <GlassCard className="p-6 text-sm text-neutral-700 dark:text-neutral-300">No swaps right now.</GlassCard>
      )}
    </section>
  );
}

function App() {
  const demo = new URLSearchParams(location.search).has("demo");
  const { session, loading, error } = useSession();
  const [tab, setTab] = useState<string>(() => {
    const hash = location.hash.replace("#", "");
    return hash === "roster" || hash === "settings" ? hash : "market";
  });
  const effective = demo ? DEMO_SESSION : session;
  const user = effective?.user || null;

  return (
    <div className="app-bg min-h-screen">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <header className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="grid size-11 place-items-center rounded-2xl bg-neutral-900 text-sm font-bold text-white shadow-lg">
              CS
            </div>
            <div>
              <div className="text-lg font-bold tracking-tight text-neutral-900 dark:text-white">CrewSouk</div>
              <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">Glass interface preview</div>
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
          <div className="text-center text-xs font-medium text-neutral-500 dark:text-neutral-400">
            Design preview — sample data
          </div>
        )}

        {loading && !demo ? (
          <GlassCard className="p-6 text-sm text-neutral-700 dark:text-neutral-300">Loading…</GlassCard>
        ) : error && !demo ? (
          <GlassCard className="p-6 text-sm text-red-700 dark:text-red-300">
            Couldn’t reach the API. Open the main app first.
          </GlassCard>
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
    </div>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(<App />);
