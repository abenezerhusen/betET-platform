"use client";

import { useMemo, useState } from "react";
import { Search, Star, ChevronDown, ChevronUp } from "lucide-react";
import { OddsButton } from "@/components/OddsButton";
import type { sportsApi } from "@/lib/api";

type SportsMarket = sportsApi.SportsMarket;

export interface MatchMarketViewProps {
  homeTeam: string;
  awayTeam: string;
  league: string;
  leagueFlag?: string;
  date?: string;
  time?: string;
  /** Backend status string, e.g. "live" | "upcoming" | "scheduled". */
  status?: string;
  homeScore?: number | null;
  awayScore?: number | null;
  minute?: number | null;
  /** Full market book for the fixture (from GET /api/sports/matches/:id). */
  markets: SportsMarket[];
  /** Sportsbook event id threaded to the Betslip via OddsButton. */
  eventId?: string;
  /** Show the skeleton/loading state while the market book is fetched. */
  loading?: boolean;
}

/* ------------------------------------------------------------------ */
/* Category chips                                                      */
/*                                                                     */
/* Our markets carry only a `name` (no category field from the feed),  */
/* so the reference's filter chips are DERIVED from the market name.   */
/* A market that matches no specific chip still always appears under   */
/* "All" — nothing is ever hidden or lost, so this is purely a view    */
/* filter and can never drop a bettable market.                        */
/* ------------------------------------------------------------------ */
const CHIP_MATCHERS: { key: string; label: string; test: (name: string) => boolean }[] = [
  { key: "all", label: "All", test: () => true },
  {
    key: "popular",
    label: "Popular",
    test: (n) =>
      /(match result|full[-\s]?time result|1\s?x\s?2|both teams to score|btts|double chance|over\/under 2\.5|total goals|draw no bet)/i.test(
        n,
      ),
  },
  {
    key: "result",
    label: "Result",
    test: (n) =>
      /(result|1\s?x\s?2|double chance|draw no bet|winner|to win|to qualify|which team|handicap|half[-\s]?time\/full[-\s]?time)/i.test(
        n,
      ),
  },
  {
    key: "goals",
    label: "Goals",
    test: (n) =>
      /(goal|over|under|total|both teams to score|btts|to score|clean sheet|odd\/even|exact score|correct score)/i.test(
        n,
      ),
  },
  {
    key: "halves",
    label: "Halves",
    test: (n) => /(half|1st|2nd|half[-\s]?time|first half|second half|\bht\b)/i.test(n),
  },
  {
    key: "combos",
    label: "Combos",
    test: (n) =>
      /(&|\band\b|\+|combo|multi|result.*(goal|total|score)|half[-\s]?time\/full[-\s]?time)/i.test(n),
  },
];


export function MatchMarketView({
  homeTeam,
  awayTeam,
  league,
  leagueFlag,
  date,
  time,
  status,
  homeScore,
  awayScore,
  minute,
  markets,
  eventId,
  loading,
}: MatchMarketViewProps) {
  const [query, setQuery] = useState("");
  const [activeChip, setActiveChip] = useState("all");
  // Collapsed market ids (default = every market expanded, matching the
  // reference where all sections are open).
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  // Favourited market ids — a local, cosmetic pin that floats a market to the
  // top. Purely visual; does not touch odds, data, or the bet slip.
  const [favorites, setFavorites] = useState<Set<string>>(new Set());

  const isLive = (status ?? "").toLowerCase() === "live";

  // Only markets that actually have selections to bet on.
  const liveMarkets = useMemo(
    () => (markets ?? []).filter((m) => m.selections && m.selections.length > 0),
    [markets],
  );

  // Per-chip counts shown as a small badge on each chip.
  const chipCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const chip of CHIP_MATCHERS) {
      counts[chip.key] = liveMarkets.filter((m) => chip.test(m.name)).length;
    }
    return counts;
  }, [liveMarkets]);

  // Chips with at least one market (All always shown). Keeps the row free of
  // empty filters when a fixture has a thin market book.
  const chips = useMemo(
    () => CHIP_MATCHERS.filter((c) => c.key === "all" || chipCounts[c.key] > 0),
    [chipCounts],
  );

  const visibleMarkets = useMemo(() => {
    const chip = CHIP_MATCHERS.find((c) => c.key === activeChip) ?? CHIP_MATCHERS[0];
    const q = query.trim().toLowerCase();
    const filtered = liveMarkets.filter(
      (m) => chip.test(m.name) && (q === "" || m.name.toLowerCase().includes(q)),
    );
    // Favourited markets float to the top; otherwise keep feed order.
    return [...filtered].sort((a, b) => {
      const fa = favorites.has(a.id) ? 0 : 1;
      const fb = favorites.has(b.id) ? 0 : 1;
      return fa - fb;
    });
  }, [liveMarkets, activeChip, query, favorites]);

  const toggleCollapse = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleFavorite = (id: string) =>
    setFavorites((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="mx-auto w-full max-w-3xl px-2.5 py-2.5 sm:px-4 sm:py-3.5">
      {/* ---------- Match header (centred, reference style) ---------- */}
      <div
        className="rounded-lg px-3 py-3 sm:px-4 sm:py-3.5 text-center"
        style={{ background: "var(--mezzo-bg-secondary)" }}
      >
        <div className="flex items-center justify-center gap-1.5 text-[13px]">
          {leagueFlag ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={leagueFlag} alt="" className="w-4 h-3 rounded-sm shrink-0" />
          ) : null}
          <span className="font-medium text-gray-200 truncate max-w-[70%]">{league}</span>
        </div>
        <div className="mt-0.5 text-[11px] text-gray-400">
          {isLive ? (
            <span className="inline-flex items-center gap-1 font-semibold text-red-400">
              <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
              LIVE{typeof minute === "number" ? ` ${minute}'` : ""}
            </span>
          ) : (
            <span>
              {date ? date : ""}
              {date && time ? " • " : ""}
              {time ? time : ""}
            </span>
          )}
        </div>

        <div className="mt-2 flex items-center justify-center gap-2 flex-wrap">
          <span className="text-sm sm:text-base font-bold leading-tight">{homeTeam}</span>
          {isLive && typeof homeScore === "number" && typeof awayScore === "number" ? (
            <span className="text-base sm:text-lg font-extrabold tabular-nums text-[var(--mezzo-accent-green)]">
              {homeScore} - {awayScore}
            </span>
          ) : (
            <span className="text-xs font-normal text-gray-400">Vs</span>
          )}
          <span className="text-sm sm:text-base font-bold leading-tight">{awayTeam}</span>
        </div>
      </div>

      {/* ---------- Market search ---------- */}
      <div className="mt-2.5 relative">
        <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search market..."
          aria-label="Search markets"
          className="w-full rounded-lg pl-8 pr-3 py-2 text-[13px] outline-none focus:outline-none focus-visible:outline-none"
          style={{ background: "var(--mezzo-bg-tertiary)", color: "inherit" }}
        />
      </div>

      {/* ---------- Category chips ---------- */}
      <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto hide-scrollbar pb-1">
        {chips.map((chip) => {
          const active = chip.key === activeChip;
          return (
            <button
              key={chip.key}
              onClick={() => setActiveChip(chip.key)}
              className={`shrink-0 inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                active ? "" : "hover:opacity-80"
              }`}
              style={
                active
                  ? { background: "var(--mezzo-accent-green)", color: "#000" }
                  : { background: "var(--mezzo-bg-tertiary)", color: "#cbd5e1" }
              }
              aria-pressed={active}
            >
              <span>{chip.label}</span>
              <span
                className="rounded-full px-1.5 text-[10px] leading-4"
                style={{
                  background: active ? "rgba(0,0,0,0.18)" : "var(--mezzo-bg-primary)",
                  color: active ? "#000" : "#94a3b8",
                }}
              >
                {chipCounts[chip.key]}
              </span>
            </button>
          );
        })}
      </div>

      {/* ---------- Markets ---------- */}
      <div className="mt-2.5 space-y-2">
        {loading && liveMarkets.length === 0 ? (
          <div
            className="rounded-lg px-3 py-8 text-center text-[13px] text-gray-400"
            style={{ background: "var(--mezzo-bg-secondary)" }}
          >
            Loading markets…
          </div>
        ) : visibleMarkets.length === 0 ? (
          <div
            className="rounded-lg px-3 py-8 text-center text-[13px] text-gray-400"
            style={{ background: "var(--mezzo-bg-secondary)" }}
          >
            {liveMarkets.length === 0 ? "No markets available for this match." : "No markets match your filter."}
          </div>
        ) : (
          visibleMarkets.map((market) => {
            const open = !collapsed.has(market.id);
            const fav = favorites.has(market.id);
            const n = market.selections.length;
            // Reference layout: 1/X/2 and 2-way markets sit in equal full-width
            // columns; longer lists (totals, correct score) wrap into a grid.
            const cols =
              n === 2
                ? "grid-cols-2"
                : n === 3
                ? "grid-cols-3"
                : "grid-cols-2 sm:grid-cols-3";
            return (
              <div
                key={market.id}
                className="rounded-lg overflow-hidden"
                style={{ background: "var(--mezzo-bg-secondary)" }}
              >
                <div className="flex items-center justify-between px-2.5 py-2">
                  <button
                    onClick={() => toggleFavorite(market.id)}
                    className="shrink-0 mr-2 p-0.5"
                    aria-label={fav ? "Unpin market" : "Pin market"}
                    aria-pressed={fav}
                  >
                    <Star
                      className="w-3.5 h-3.5 transition-colors"
                      style={{
                        color: fav ? "var(--mezzo-accent-yellow)" : "#64748b",
                        fill: fav ? "var(--mezzo-accent-yellow)" : "transparent",
                      }}
                    />
                  </button>
                  <button
                    onClick={() => toggleCollapse(market.id)}
                    className="flex-1 flex items-center justify-between min-w-0 text-left"
                    aria-expanded={open}
                  >
                    <span className="font-semibold text-[13px] truncate">{market.name}</span>
                    {open ? (
                      <ChevronUp className="w-4 h-4 text-gray-400 shrink-0 ml-2" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-gray-400 shrink-0 ml-2" />
                    )}
                  </button>
                </div>

                {open && (
                  <div className="px-2.5 pb-2.5">
                    <div className={`grid ${cols} gap-1.5`}>
                      {market.selections.map((sel) => (
                        <OddsButton
                          key={sel.id}
                          homeTeam={homeTeam}
                          awayTeam={awayTeam}
                          league={league}
                          date={date ?? ""}
                          time={time ?? ""}
                          market={market.name}
                          selection={sel.name}
                          odds={Number(sel.odds)}
                          selectionId={String(sel.id)}
                          marketId={String(market.id)}
                          eventId={eventId}
                          className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-md text-left transition-opacity hover:opacity-90"
                          style={{ background: "var(--mezzo-bg-tertiary)" }}
                        >
                          <span className="text-[11px] text-gray-400 truncate">{sel.name}</span>
                          <span className="text-[13px] font-bold text-[var(--mezzo-accent-green)] tabular-nums shrink-0">
                            {Number.isFinite(Number(sel.odds)) ? Number(sel.odds).toFixed(2) : "—"}
                          </span>
                        </OddsButton>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
