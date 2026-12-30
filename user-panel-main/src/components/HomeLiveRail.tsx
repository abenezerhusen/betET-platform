"use client";

/**
 * HomeLiveRail — a horizontal, scrollable "LIVE NOW" strip shown on the home
 * board directly below the date filter. Mirrors the look of the main board's
 * live cards: league + live minute, teams + score, and the 1 / X / 2 Match
 * Result odds (wired to the Betslip via OddsButton, same as every other odds
 * button on the site). "More markets" and "All live matches" reuse existing
 * routes (/match/[id] and /live). Renders nothing when there are no live
 * fixtures so it never adds empty space.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { Activity, Globe, ChevronRight } from "lucide-react";
import { sportsApi } from "@/lib/api";
import { OddsButton } from "@/components/OddsButton";

type Row = sportsApi.SportsMatchRow;

const num = (v: unknown): number => {
  if (v == null || v === "") return NaN;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : NaN;
};
const fmt = (v: number): string => (Number.isFinite(v) ? v.toFixed(2) : "—");

function partsFromStart(startsAt: string): { date: string; time: string } {
  const s = new Date(startsAt);
  const date = `${String(s.getDate()).padStart(2, "0")}/${String(
    s.getMonth() + 1,
  ).padStart(2, "0")}`;
  const time = `${String(s.getHours()).padStart(2, "0")}:${String(
    s.getMinutes(),
  ).padStart(2, "0")}`;
  return { date, time };
}

export function HomeLiveRail() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const load = async () => {
      try {
        const res = await sportsApi.listSportsMatches({ status: "live", limit: 20 });
        if (cancelled) return;
        setRows(res.items ?? []);
      } catch {
        /* keep the last good list on a transient error */
      } finally {
        if (!cancelled) setLoaded(true);
      }
    };
    void load();
    // Match the /live page cadence (poll every 10s).
    timer = setInterval(load, 10_000);
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, []);

  // Hide entirely until we have live fixtures — no empty section, no layout shift.
  if (!loaded || rows.length === 0) return null;

  return (
    <div className="border-b" style={{ borderColor: "var(--mezzo-border)" }}>
      {/* Header */}
      <div className="flex items-center justify-between px-3 sm:px-4 pt-3 pb-2">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-red-500 animate-pulse" />
          <span className="text-sm font-bold text-white tracking-wide">LIVE NOW</span>
          <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[11px] font-bold leading-none">
            {rows.length}
          </span>
        </div>
        <Link
          href="/live"
          className="text-xs font-semibold text-[var(--mezzo-accent-green)] hover:opacity-80"
        >
          All live matches
        </Link>
      </div>

      {/* Horizontal rail */}
      <div className="flex gap-3 overflow-x-auto hide-scrollbar px-3 sm:px-4 pb-3">
        {rows.map((r) => {
          const { date, time } = partsFromStart(r.starts_at);
          const league = r.league ?? r.sport;
          const cells = [
            { label: "1", odd: num(r.home_odds), selId: r.home_selection_id },
            { label: "X", odd: num(r.draw_odds), selId: r.draw_selection_id },
            { label: "2", odd: num(r.away_odds), selId: r.away_selection_id },
          ];
          return (
            <div
              key={r.id}
              className="shrink-0 w-[260px] sm:w-[280px] rounded-lg border p-3"
              style={{
                background: "var(--mezzo-bg-secondary)",
                borderColor: "var(--mezzo-border)",
              }}
            >
              {/* League + live minute */}
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Globe className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                  <span className="text-[11px] text-gray-400 truncate">{league}</span>
                </div>
                <span className="inline-flex items-center gap-1 shrink-0 px-1.5 py-0.5 rounded bg-red-600/15 text-red-500 text-[11px] font-bold leading-none">
                  <Activity className="w-3 h-3 animate-pulse" />
                  {r.minute ? `${r.minute}'` : "LIVE"}
                </span>
              </div>

              {/* Teams + score */}
              <Link
                href={`/match/${r.id}`}
                className="flex items-center justify-between gap-2 mb-2.5 group"
              >
                <span className="text-sm font-medium text-white truncate group-hover:opacity-80">
                  {r.home_team} <span className="text-gray-500">Vs</span> {r.away_team}
                </span>
                <span className="text-sm font-bold text-[var(--mezzo-accent-green)] shrink-0 whitespace-nowrap">
                  {r.home_score ?? 0} – {r.away_score ?? 0}
                </span>
              </Link>

              {/* 1 / X / 2 Match Result odds */}
              <div className="grid grid-cols-3 gap-1.5">
                {cells.map((c) =>
                  Number.isFinite(c.odd) ? (
                    <OddsButton
                      key={c.label}
                      homeTeam={r.home_team}
                      awayTeam={r.away_team}
                      league={league}
                      date={date}
                      time={time}
                      market="Match Result"
                      selection={c.label}
                      odds={c.odd}
                      selectionId={c.selId ?? undefined}
                      eventId={r.id}
                      marketId={r.match_result_market_id ?? undefined}
                      className="flex flex-col items-center justify-center rounded py-1.5 text-center transition-colors hover:opacity-80"
                      style={{ background: "var(--mezzo-bg-tertiary)" }}
                    >
                      <span className="text-[10px] text-gray-500 leading-none mb-0.5">
                        {c.label}
                      </span>
                      <span className="text-[13px] font-bold text-[var(--mezzo-accent-yellow)] leading-none">
                        {fmt(c.odd)}
                      </span>
                    </OddsButton>
                  ) : (
                    <div
                      key={c.label}
                      className="flex flex-col items-center justify-center rounded py-1.5 text-center"
                      style={{ background: "var(--mezzo-bg-tertiary)" }}
                    >
                      <span className="text-[10px] text-gray-500 leading-none mb-0.5">
                        {c.label}
                      </span>
                      <span className="text-[13px] font-bold text-gray-500 leading-none">—</span>
                    </div>
                  ),
                )}
              </div>

              {/* More markets → match detail */}
              <Link
                href={`/match/${r.id}`}
                className="mt-2 flex items-center justify-end gap-0.5 text-[11px] font-semibold text-[var(--mezzo-accent-green)] hover:opacity-80"
              >
                More markets
                <ChevronRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          );
        })}
      </div>
    </div>
  );
}
