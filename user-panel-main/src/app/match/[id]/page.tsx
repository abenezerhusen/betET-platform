"use client";

import { useEffect, useMemo, useState } from "react";
import { Betslip } from "@/components/Betslip";
import { MatchMarketView } from "@/components/MatchMarketView";
import { useParams } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { sportsApi } from "@/lib/api";

export default function MatchDetailsPage() {
  const params = useParams();
  const matchId = params.id as string;
  const [match, setMatch] = useState<sportsApi.SportsMatchDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      sportsApi
        .getSportsMatch(matchId)
        .then((res) => {
          if (!cancelled) {
            setMatch(res);
            setLoading(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setMatch(null);
            setLoading(false);
          }
        });
    void load();
    const id = setInterval(() => void load(), 30_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [matchId]);

  const kickoff = useMemo(
    () => (match?.starts_at ? new Date(match.starts_at) : null),
    [match?.starts_at],
  );
  const dateStr = kickoff ? kickoff.toLocaleDateString() : "";
  const timeStr = kickoff
    ? kickoff.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "";

  return (
    <div className="flex min-h-[calc(100vh-120px)]">
      <div className="flex-1 min-w-0" style={{ background: "var(--mezzo-bg-primary)" }}>
        <div className="px-3 pt-3 sm:px-4">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-sm text-gray-400 hover:text-white transition-colors"
          >
            <ChevronLeft className="w-5 h-5" />
            <span>Back</span>
          </Link>
        </div>

        <MatchMarketView
          homeTeam={match?.home_team ?? "Home Team"}
          awayTeam={match?.away_team ?? "Away Team"}
          league={match?.league ?? match?.sport ?? "Sports"}
          date={dateStr}
          time={timeStr}
          status={match?.status}
          homeScore={match?.home_score}
          awayScore={match?.away_score}
          minute={match?.minute}
          markets={match?.markets ?? []}
          eventId={match?.id ? String(match.id) : undefined}
          loading={loading}
        />
      </div>

      <Betslip />
    </div>
  );
}
