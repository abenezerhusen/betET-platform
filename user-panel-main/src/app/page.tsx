"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { LeftSidebarSports } from "@/components/LeftSidebarSports";
import { Betslip } from "@/components/Betslip";
import { MatchCard } from "@/components/MatchCard";
import MobileMainNavTabs from "@/components/MobileMainNavTabs";
import {
  useHomeGames,
  HomeGamesStrip,
  HomePopularGames,
} from "@/components/HomeGames";
import { Calendar as CalendarIcon, Search } from "lucide-react";
import { OddsButton } from "@/components/OddsButton";
import { MatchMarketView } from "@/components/MatchMarketView";
import { HomeLiveRail } from "@/components/HomeLiveRail";
import { DEFAULT_TOP_LEAGUES } from "@/components/SportsCatalog";
import {
  sports as sportsCatalog,
  getSportForBackendKey,
  getDefaultSport,
  type Sport,
} from "@/data/sportsCatalog";
import * as sportsApi from "@/lib/api/sports";
import { publicConfigApi } from "@/lib/api";
import type { PromotionBanner, PublicGeneral } from "@/lib/api/publicConfig";

// ---------------------------------------------------------------------------
// Time filter helpers
// ---------------------------------------------------------------------------

type TimeFilter = "today" | "tomorrow" | "week" | "calendar";

// Normalize a league/sport string for tolerant comparison ("Spain - LaLiga"
// vs "Spain - La Liga") — lowercase and strip everything but letters/digits.
const normKey = (s: string | null | undefined): string =>
  (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

// Home league filter: "all" shows every league for the sport, "top" shows only
// the curated major leagues. A specific league name narrows the board further.
type LeagueMode = "all" | "top";

/**
 * Parse a match's `date` (DD/MM) + `time` (HH:MM) into a real Date.
 * The sample dataset doesn't store the year, so we default to the current
 * year and bump forward when the resulting date would otherwise be far in
 * the past (keeping the feed feeling "upcoming").
 */
function toMatchDate(dateStr: string, timeStr: string): Date {
  const [dd = 1, mm = 1] = dateStr.split("/").map((v) => parseInt(v, 10));
  const [hh = 0, mi = 0] = timeStr.split(":").map((v) => parseInt(v, 10));
  const now = new Date();
  const candidate = new Date(now.getFullYear(), (mm || 1) - 1, dd || 1, hh, mi);
  const msPerDay = 24 * 60 * 60 * 1000;
  if (candidate.getTime() < now.getTime() - 180 * msPerDay) {
    return new Date(now.getFullYear() + 1, (mm || 1) - 1, dd || 1, hh, mi);
  }
  return candidate;
}

function isMatchBettable(startsAt?: string, date?: string, time?: string): boolean {
  if (startsAt) {
    const kickoff = new Date(startsAt).getTime();
    return Number.isFinite(kickoff) && kickoff > Date.now();
  }
  if (date && time) {
    return toMatchDate(date, time).getTime() > Date.now();
  }
  return true;
}

function filterMatchesByTime<T extends { date: string; time: string; startsAt?: string }>(
  list: T[],
  filter: TimeFilter,
  calendarDate: string,
): T[] {
  const now = new Date();
  // Never offer fixtures for betting once kickoff has passed.
  const bettable = list.filter((m) => isMatchBettable(m.startsAt, m.date, m.time));

  // Resolve each match to a real kickoff timestamp once.
  const kickoffMs = (m: T): number =>
    m.startsAt ? new Date(m.startsAt).getTime() : toMatchDate(m.date, m.time).getTime();

  if (filter === "today") {
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);
    return bettable.filter((m) => {
      const t = kickoffMs(m);
      return t >= now.getTime() && t <= end.getTime();
    });
  }
  if (filter === "tomorrow") {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() + 1); // tomorrow 00:00
    const end = new Date(start);
    end.setHours(23, 59, 59, 999); // tomorrow 23:59
    return bettable.filter((m) => {
      const t = kickoffMs(m);
      return t >= start.getTime() && t <= end.getTime();
    });
  }
  if (filter === "week") {
    // Current calendar week: from now through the end of the coming Sunday
    // (week treated as Monday–Sunday). If today is Sunday, the window is today.
    const day = now.getDay(); // 0 = Sun … 6 = Sat
    const daysUntilSunday = day === 0 ? 0 : 7 - day;
    const end = new Date(now);
    end.setDate(now.getDate() + daysUntilSunday);
    end.setHours(23, 59, 59, 999);
    return bettable.filter((m) => {
      const t = kickoffMs(m);
      return t >= now.getTime() && t <= end.getTime();
    });
  }
  if (filter === "calendar" && calendarDate) {
    const [y, mo, d] = calendarDate.split("-").map((v) => parseInt(v, 10));
    const start = new Date(y, (mo || 1) - 1, d || 1, 0, 0, 0, 0);
    const end = new Date(y, (mo || 1) - 1, d || 1, 23, 59, 59, 999);
    return bettable.filter((m) => {
      const t = kickoffMs(m);
      return t >= start.getTime() && t <= end.getTime();
    });
  }
  return bettable;
}

/**
 * Shape returned by `MatchCard`. Every instance is sourced from the
 * provider via `/api/sports/matches`; there is no mock fallback.
 */
interface HomeMatch {
  id?: string;
  /** Backend sport key (e.g. "football", "ice-hockey") when API-sourced. */
  sport?: string;
  league: string;
  leagueFlag: string;
  homeTeam: string;
  awayTeam: string;
  date: string;
  time: string;
  /** ISO kickoff from the backend — used to hide/disable started fixtures. */
  startsAt?: string;
  sideBets: number;
  odds: {
    home: number;
    draw: number;
    away: number;
    home1x: number;
    draw12: number;
    away2x: number;
    yesScore: number;
    noScore: number;
  };
  // Stable backend selection IDs for the 1x2 market — populated only
  // when the row came from the API. Threaded into MatchCard so each
  // pick from the home page carries a real selection_id and our
  // offline-reserve flow (Section 16 Flow B) can persist the bet.
  selectionIds?: {
    home?: string | null;
    draw?: string | null;
    away?: string | null;
  };
  eventId?: string;
  marketId?: string | null;
}

/**
 * Build a flag URL for a backend match row.
 *
 * The backend stores `league` as e.g. "England - Premier League". We
 * extract the country prefix and look it up in the static sports catalog
 * so we can re-use the existing flag CDN URLs without making a second
 * round-trip.
 */
// Same globe icon the sidebar menu (SportsCatalog) uses as its country/league
// fallback, so international competitions (e.g. "Europe - UEFA Nations League")
// show the SAME icon in the match list as they do in the menu instead of the
// generic PlayCore logo.
const GLOBE_ICON = "https://ext.same-assets.com/1203561035/3182885345.svg";

function leagueFlagFor(league: string | null | undefined): string {
  if (!league) return GLOBE_ICON;
  const country = league.split(" - ")[0]?.trim();
  if (!country) return GLOBE_ICON;
  for (const sport of sportsCatalog) {
    const node = sport.countries.find(
      (c) => c.name.toLowerCase() === country.toLowerCase(),
    );
    if (node?.flag) return node.flag;
  }
  return GLOBE_ICON;
}

/**
 * Map a backend `sports_events` row into the shape `MatchCard` expects.
 * We don't have the detail markets here so the secondary odds (home1x,
 * draw12, …) fall back to neutral values derived from the headline 1x2.
 * Clicking the side-bets button still routes through to the detail view
 * which loads the full markets via `GET /api/sports/matches/:id`.
 */
function backendMatchToHome(row: sportsApi.SportsMatchRow): HomeMatch {
  const starts = new Date(row.starts_at);
  const date = `${String(starts.getDate()).padStart(2, "0")}/${String(
    starts.getMonth() + 1,
  ).padStart(2, "0")}`;
  const time = `${String(starts.getHours()).padStart(2, "0")}:${String(
    starts.getMinutes(),
  ).padStart(2, "0")}`;
  // Postgres NUMERIC columns are serialized as strings by node-postgres,
  // so the typed `number` field arrives as e.g. "1.50". Coerce eagerly
  // so the MatchCard's `.toFixed(2)` calls don't crash on a string.
  const toNum = (v: unknown, fallback = 0): number => {
    // Number(null) / Number('') coerce to 0, which would render as a fake
    // "0.00" odd — treat absent values as missing so the fallback applies.
    if (v == null || v === '') return fallback;
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  // Headline 1x2 is always real (the list only returns priced fixtures).
  // Draw may be absent for two-way sports (tennis) → NaN renders as "—".
  const homeOdds = toNum(row.home_odds, NaN);
  const drawOdds = toNum(row.draw_odds, NaN);
  const awayOdds = toNum(row.away_odds, NaN);
  return {
    id: row.id,
    sport: row.sport,
    league: row.league ?? row.sport,
    leagueFlag: leagueFlagFor(row.league),
    homeTeam: row.home_team,
    awayTeam: row.away_team,
    date,
    time,
    startsAt: row.starts_at,
    // "+N" badge = real number of pickable outcomes (selections) across every
    // market imported for this fixture — the real depth from the provider, no
    // catalog placeholder count.
    sideBets: (row.selection_count ?? 0) as number,
    odds: {
      home: homeOdds,
      draw: drawOdds,
      away: awayOdds,
      // Secondary markets come straight from the provider. When a fixture
      // hasn't been priced for a given market yet the value is NaN, which
      // the MatchCard renders as "—" — never a fabricated proxy.
      home1x: toNum(row.home1x_odds, NaN),
      draw12: toNum(row.draw12_odds, NaN),
      away2x: toNum(row.away2x_odds, NaN),
      yesScore: toNum(row.yes_score_odds, NaN),
      noScore: toNum(row.no_score_odds, NaN),
    },
    selectionIds: {
      home: row.home_selection_id ?? null,
      draw: row.draw_selection_id ?? null,
      away: row.away_selection_id ?? null,
    },
    eventId: row.id,
    marketId: row.match_result_market_id ?? null,
  };
}

// The per-sport betting markets are defined in `src/data/sportsCatalog.ts`.
// They're looked up at runtime inside `HomePageInner` via
// `selectedSport.bettingMarkets`, so adding new sports, markets, or odds is
// purely a data-level change (no JSX or control-flow edits needed here).

export default function HomePage() {
  return (
    <Suspense fallback={null}>
      <HomePageInner />
    </Suspense>
  );
}

function HomePageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname() ?? "/";
  // Drives the URL-based open/close of the drill-down so any "HOME" link
  // (which points at "/") reliably returns to the feed. `pendingPreselect`
  // carries the exact match tapped from the feed so the detail opens on it
  // after the URL round-trip; `loadedLeagueKey` de-dupes the load effect so
  // switching matches doesn't refetch the same league twice.
  const pendingPreselectRef = useRef<HomeMatch | null>(null);
  const loadedLeagueKeyRef = useRef<string | null>(null);
  // Home casino game surfaces (top rail + Popular Games grid). Single shared
  // fetch of the same game universe the Games page shows.
  const { games: homeGames, popular: homePopular, loading: homeGamesLoading } =
    useHomeGames();
  const [showDetailedView, setShowDetailedView] = useState(false);
  const [selectedMatch, setSelectedMatch] = useState<any>(null);
  const [selectedLeague, setSelectedLeague] = useState("");
  const [selectedSport, setSelectedSport] = useState<Sport>(() => getDefaultSport());
  // Real matches for the currently opened league (drill-down middle panel).
  // Populated from `GET /api/sports/matches?league=…` so team names, kickoff
  // times and odds are the real ones — never mock placeholders.
  const [sidebarMatches, setSidebarMatches] = useState<HomeMatch[]>([]);
  const [leagueLoading, setLeagueLoading] = useState(false);
  // League BOARD view (sidebar menu click) — shows a league's upcoming matches
  // as the standard MatchCard feed (same card style as the home board),
  // distinct from the single-match detail opened by the "More Markets" (+N)
  // button. Null when we're not viewing a league board.
  const [leagueBoardMatches, setLeagueBoardMatches] = useState<HomeMatch[]>([]);
  const [leagueBoardName, setLeagueBoardName] = useState<string | null>(null);
  // Real markets for the currently opened fixture (fetched from /matches/:id).
  // Drives the detail panel's market list so the odds/markets shown match the
  // synced provider data instead of the static catalog placeholders.
  const [detailMarkets, setDetailMarkets] = useState<sportsApi.SportsMarket[]>([]);
  // Full fixture detail for the opened match (status/score/minute) so the
  // detail header can show a live scoreline when the fixture is in-play.
  const [detail, setDetail] = useState<sportsApi.SportsMatchDetail | null>(null);

  // Pulled from `GET /api/sports/matches?status=upcoming`. Starts empty and
  // is populated exclusively from the provider — no mock snapshot. The list
  // endpoint only returns fixtures that carry real odds.
  const [matches, setMatches] = useState<HomeMatch[]>([]);

  // Time-based logic (scheduleFromNow / time filters) depends on `Date.now()`,
  // which differs between the SSR pass and client hydration and would trigger
  // React hydration mismatches. Keep the first client render identical to the
  // server (no wall-clock rewriting/filtering) and switch it on after mount.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Independent time filters for each tab so switching tabs doesn't lose
  // the user's current selection. Both tabs open on "today" because the main
  // feed is meant to show matches happening today by default.
  const [upcomingFilter, setUpcomingFilter] = useState<TimeFilter>("week");
  const [upcomingCalendar, setUpcomingCalendar] = useState<string>("");
  // Home sports-nav league filter. `leagueMode` picks which chip list shows
  // (all leagues vs curated top leagues) and the board's base scope;
  // `activeLeague` is a specific league selected from the chips ("" = none).
  // Plus a small inline search.
  const [leagueMode, setLeagueMode] = useState<LeagueMode>("all");
  const [activeLeague, setActiveLeague] = useState<string>("");
  const [search, setSearch] = useState<string>("");
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  // Switching sports from the home nav resets the league filter + search.
  const selectHomeSport = (s: Sport) => {
    setSelectedSport(s);
    setLeagueMode("all");
    setActiveLeague("");
    setSearch("");
  };
  // "Top Leagues" definition — the SAME source the left sidebar uses: the
  // admin-configured Top Leagues (Settings → General → Top Leagues), falling
  // back to the built-in defaults. Each entry is a { sport, full } pair where
  // `full` is the "Country - League" name. "All Leagues" always shows every
  // league; "Top Leagues" shows only those in this curated set.
  const [topLeagueDefs, setTopLeagueDefs] = useState<{ sport: string; full: string }[]>(
    () =>
      DEFAULT_TOP_LEAGUES.map((e) => ({
        sport: e.sport,
        full: `${e.country} - ${e.league}`,
      })),
  );
  useEffect(() => {
    let cancelled = false;
    publicConfigApi
      .listTopBets()
      .then(({ items }) => {
        if (cancelled) return;
        const rows = (items ?? []).filter((e) => (e.league ?? "").trim());
        if (rows.length > 0) {
          setTopLeagueDefs(
            rows.map((e) => ({
              sport: (e.sport_type ?? "football").toLowerCase().replace(/\s+/g, "-"),
              full: (e.league ?? "").trim(),
            })),
          );
        }
      })
      .catch(() => {
        /* keep the built-in defaults */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Home feed pagination — render a compact initial batch (20) and reveal the
  // rest via a "Load More" button. This is purely a client-side display cap
  // over the already-fetched list: data, filters, odds and betting flow are
  // unchanged; it just avoids rendering the whole feed at once so more matches
  // fit the first view.
  const HOME_PAGE_SIZE = 20;
  const [upcomingVisible, setUpcomingVisible] = useState(HOME_PAGE_SIZE);
  // Reset back to the first 20 whenever the active time filter changes so each
  // filter view starts fresh.
  useEffect(() => {
    setUpcomingVisible(HOME_PAGE_SIZE);
  }, [upcomingFilter, upcomingCalendar, selectedSport, leagueMode, activeLeague, search]);

  // Fetch upcoming matches from the backend (`status=upcoming` is a
  // spec alias for `scheduled`). Whatever the provider returns is exactly
  // what renders — an empty result shows the empty state, never mock data.
  useEffect(() => {
    let cancelled = false;
    sportsApi
      .listSportsMatches({ status: "upcoming", limit: 50 }, 10_000)
      .then((res) => {
        if (cancelled) return;
        setMatches((res.items ?? []).map(backendMatchToHome));
      })
      .catch(() => {
        if (!cancelled) setMatches([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- Dynamic banner slider -----------------------------------------------
  const [banners, setBanners] = useState<PromotionBanner[]>([]);
  const [brandingCfg, setBrandingCfg] = useState<PublicGeneral | null>(null);
  const [bannerIdx, setBannerIdx] = useState(0);
  // Whether the first banner fetch has resolved. Until it has we render a
  // neutral placeholder instead of the static fallback, so the configured
  // carousel banner doesn't get preceded by a flash of the default banner.
  const [bannersLoaded, setBannersLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const fetchBanners = () => {
      Promise.all([
        publicConfigApi.listPromotionBanners().catch(() => ({ items: [] as PromotionBanner[] })),
        publicConfigApi.getPublicGeneral().catch(() => null),
      ]).then(([res, cfg]) => {
        if (cancelled) return;
        const active = (res.items ?? []).filter((b) => b.is_active !== false);
        setBanners(active.length > 0 ? active : []);
        if (cfg) setBrandingCfg(cfg);
        setBannersLoaded(true);
      }).catch(() => {
        // On failure fall back to the static banner (mark as loaded so it shows).
        if (!cancelled) setBannersLoaded(true);
      });
    };
    fetchBanners();
    const onVisible = () => { if (document.visibilityState === 'visible') fetchBanners(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // Auto-advance banner every 5 seconds when multiple banners are configured
  useEffect(() => {
    if (banners.length <= 1) return;
    const id = setInterval(() => setBannerIdx((i) => (i + 1) % banners.length), 5000);
    return () => clearInterval(id);
  }, [banners.length]);

  // The hardcoded fallback uses an old DD/MM snapshot; rewrite those
  // entries so the time filters (Today/Tomorrow/This Week/Calendar) keep
  // working even when the API is offline. Real backend rows already
  // come with the live `starts_at` so we leave them alone.
  const upcomingMatches = useMemo(() => matches, [matches]);

  // Home board source = matches of the sport selected in the home sports-nav,
  // narrowed by the active league chip and the inline search. The time filter
  // + fallback below operate on this subset, so the sports nav and league
  // chips actually drive the board. (All current provider matches are
  // football, so the default Football view is unchanged.)
  const sportMatches = useMemo(
    () =>
      upcomingMatches.filter(
        (m) => getSportForBackendKey(m.sport).key === selectedSport.key,
      ),
    [upcomingMatches, selectedSport],
  );
  // Distinct leagues present for the selected sport, most-matches first — these
  // become the league chips (reusing already-fetched data, no duplication).
  const leagueChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of sportMatches) {
      const lg = (m.league ?? "").trim();
      if (lg) counts.set(lg, (counts.get(lg) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([full]) => full);
  }, [sportMatches]);
  // Curated TOP leagues for the selected sport (admin config / built-in
  // defaults — the SAME list the left sidebar's "Top Leagues" shows).
  const topLeaguesList = useMemo(() => {
    const sportNorm = normKey(selectedSport.key);
    const curated = topLeagueDefs
      .filter((t) => normKey(t.sport) === sportNorm)
      .map((t) => t.full);
    // No curated list for this sport → fall back to its loaded leagues.
    return curated.length > 0 ? curated : leagueChips;
  }, [topLeagueDefs, selectedSport, leagueChips]);
  // The FULL league list for the sport — the curated top leagues first, then
  // every league from the static catalog (Argentina … through the whole list).
  // De-duped. This is what "All Leagues" scrolls through.
  const allLeaguesList = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    const push = (full: string) => {
      const k = normKey(full);
      if (full && !seen.has(k)) {
        seen.add(k);
        out.push(full);
      }
    };
    topLeaguesList.forEach(push);
    for (const c of selectedSport.countries) {
      for (const lg of c.leagues) push(`${c.name} - ${lg}`);
    }
    return out.length > 0 ? out : leagueChips;
  }, [selectedSport, topLeaguesList, leagueChips]);
  // Chips shown depend on the active mode; "Top Leagues" board filter uses the
  // curated set.
  const displayLeagues = leagueMode === "top" ? topLeaguesList : allLeaguesList;
  const topLeagueSet = useMemo(
    () => new Set(topLeaguesList.map(normKey)),
    [topLeaguesList],
  );
  const boardMatches = useMemo(() => {
    let rows = sportMatches;
    if (activeLeague) {
      rows = rows.filter((m) => normKey(m.league) === normKey(activeLeague));
    } else if (leagueMode === "top") {
      rows = rows.filter((m) => topLeagueSet.has(normKey(m.league)));
    }
    const q = search.trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (m) =>
          m.homeTeam.toLowerCase().includes(q) ||
          m.awayTeam.toLowerCase().includes(q) ||
          (m.league ?? "").toLowerCase().includes(q),
      );
    }
    return rows;
  }, [sportMatches, leagueMode, activeLeague, topLeagueSet, search]);

  // Load the REAL market book for the opened fixture (all synced markets +
  // odds), refreshing periodically so live prices track the provider. Cleared
  // when no real fixture is selected so the catalog fallback can render.
  useEffect(() => {
    const matchId = selectedMatch?.id;
    if (!showDetailedView || !matchId) {
      setDetailMarkets([]);
      setDetail(null);
      return;
    }
    let cancelled = false;
    const load = () =>
      sportsApi
        .getSportsMatch(String(matchId))
        .then((res) => {
          if (!cancelled) {
            setDetailMarkets(res.markets ?? []);
            setDetail(res);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setDetailMarkets([]);
            setDetail(null);
          }
        });
    void load();
    const t = setInterval(() => void load(), 30_000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [showDetailedView, selectedMatch?.id]);

  // Fetch every real fixture for a league and open the detailed drill-down
  // view. Keeps the exact same UI — only the data source is the live API.
  const loadLeagueMatches = async (
    fullLeagueName: string,
    sport: Sport,
    preselect?: HomeMatch,
    preselectId?: string,
  ) => {
    setSelectedSport(sport);
    setSelectedLeague(fullLeagueName);
    setSidebarMatches([]);
    // "MORE MARKETS" flow: a tap on a specific fixture's "+N" button carries
    // that exact match as `preselect`. Open ONLY that match's detail — its full
    // market book loads via GET /matches/:id — and DO NOT list the rest of the
    // league. This keeps More-Markets = one specific match (never a list of
    // other same-league matches). The sidebar "league click" flow has no
    // preselect and still loads the whole league below.
    if (preselect) {
      setSidebarMatches([preselect]);
      setSelectedMatch(preselect);
      setShowDetailedView(true);
      setLeagueLoading(false);
      return;
    }
    setLeagueLoading(true);
    try {
      // Pull both upcoming and any in-play fixtures for the league.
      const [up, live] = await Promise.all([
        sportsApi
          .listSportsMatches({ league: fullLeagueName, status: "upcoming", limit: 100 }, 10_000)
          .then((r) => r.items ?? [])
          .catch(() => []),
        sportsApi
          .listSportsMatches({ league: fullLeagueName, status: "live", limit: 50 }, 5_000)
          .then((r) => r.items ?? [])
          .catch(() => []),
      ]);
      const mapped = [...live, ...up].map(backendMatchToHome);
      setSidebarMatches(mapped);
      if (mapped.length > 0) {
        if (!preselect) {
          // Prefer the exact fixture from the URL (?m=), else the first row.
          const target = preselectId
            ? mapped.find((m) => String(m.id) === preselectId)
            : undefined;
          setSelectedMatch(target ?? mapped[0]);
        }
        setShowDetailedView(true);
      } else if (!preselect) {
        // Empty league via deep-link — still show the frame + empty state.
        setSelectedMatch({
          league: fullLeagueName,
          leagueFlag: leagueFlagFor(fullLeagueName),
          homeTeam: "",
          awayTeam: "",
          date: "",
          time: "",
          sideBets: 0,
          odds: {
            home: 0, draw: 0, away: 0, home1x: 0, draw12: 0,
            away2x: 0, yesScore: 0, noScore: 0,
          },
        });
        setShowDetailedView(true);
      }
    } finally {
      setLeagueLoading(false);
    }
  };

  // LEAGUE BOARD: a sidebar menu click (no specific match) opens the league's
  // upcoming + live fixtures as the standard MatchCard feed — the same card
  // style as the home board — organised by that single league. This is the
  // "click England → Premier League" flow; it does NOT open the single-match
  // drill-down (that stays reserved for the "More Markets" +N button).
  const openLeagueBoard = async (fullLeagueName: string, sport: Sport) => {
    setSelectedSport(sport);
    setSelectedLeague(fullLeagueName);
    // Leaving the single-match detail view; show the board instead.
    setShowDetailedView(false);
    setSelectedMatch(null);
    setSidebarMatches([]);
    setLeagueBoardName(fullLeagueName);
    setLeagueBoardMatches([]);
    setLeagueLoading(true);
    try {
      const [up, live] = await Promise.all([
        sportsApi
          .listSportsMatches({ league: fullLeagueName, status: "upcoming", limit: 100 }, 10_000)
          .then((r) => r.items ?? [])
          .catch(() => []),
        sportsApi
          .listSportsMatches({ league: fullLeagueName, status: "live", limit: 50 }, 5_000)
          .then((r) => r.items ?? [])
          .catch(() => []),
      ]);
      // Live first, then upcoming by soonest kickoff — matches the feed order.
      const mapped = [...live, ...up].map(backendMatchToHome);
      setLeagueBoardMatches(mapped);
    } finally {
      setLeagueLoading(false);
    }
  };

  // Pre-mount the time filters are skipped (they call `Date.now()`); the full
  // list renders identically on server + first client paint, then filtering
  // applies once mounted.
  const upcomingFiltered = useMemo(
    () =>
      mounted
        ? filterMatchesByTime(boardMatches, upcomingFilter, upcomingCalendar)
        : boardMatches,
    [mounted, upcomingFilter, upcomingCalendar, boardMatches],
  );
  // All still-bettable upcoming fixtures (no time window). Used as a fallback
  // so the feed is never empty when the selected time filter has no matches —
  // we then show every upcoming match instead of an empty state.
  const upcomingBettable = useMemo(
    () =>
      mounted
        ? boardMatches.filter((m) => isMatchBettable(m.startsAt, m.date, m.time))
        : boardMatches,
    [mounted, boardMatches],
  );
  // When the chosen filter has zero fixtures but games do exist, fall back to
  // showing all upcoming matches.
  const upcomingIsFallback =
    upcomingFiltered.length === 0 && upcomingBettable.length > 0;
  const upcomingFeed = upcomingIsFallback ? upcomingBettable : upcomingFiltered;
  // URL <-> drill-down sync. The detail view's open state lives in the URL
  // query (?sport=&country=&league=&l=&m=) so that any "HOME" link (href="/")
  // closes it: clearing the query makes this effect reset the view. Opening a
  // league (sidebar or a feed "+N" tap) sets the query, which this effect then
  // loads. A ref de-dupes so re-renders don't refetch the same league.
  useEffect(() => {
    const sportKey = searchParams.get("sport");
    const country = searchParams.get("country");
    const league = searchParams.get("league");
    const full = searchParams.get("l");
    const matchId = searchParams.get("m");
    const hasParams = Boolean(full || (country && league));

    if (!hasParams) {
      // Navigated back to a bare "/" (HOME / logo / back) — close the drill
      // down and return to the feed.
      loadedLeagueKeyRef.current = null;
      pendingPreselectRef.current = null;
      setShowDetailedView(false);
      setSelectedMatch(null);
      setSidebarMatches([]);
      setSelectedLeague("");
      setLeagueBoardName(null);
      setLeagueBoardMatches([]);
      return;
    }

    const fullLeagueName = full || `${country} - ${league}`;
    const key = `${sportKey ?? ""}|${fullLeagueName}|${matchId ?? ""}`;
    if (loadedLeagueKeyRef.current === key) return; // already showing this
    loadedLeagueKeyRef.current = key;

    // Resolve the sport for the detail markets. The sidebar sends backend
    // sport keys (e.g. "ice-hockey", "american-football"); map those to a
    // catalog/synthesized Sport. Fall back to the catalog-key lookup for any
    // legacy links, then to football.
    const sport = sportKey ? getSportForBackendKey(sportKey) : getDefaultSport();
    // A feed tap stashes the exact fixture so it opens instantly; sidebar
    // links have none and fall back to matching ?m= then the first row.
    const preselect =
      pendingPreselectRef.current &&
      String(pendingPreselectRef.current.id ?? "") === (matchId ?? "")
        ? pendingPreselectRef.current
        : undefined;
    pendingPreselectRef.current = null;
    if (matchId) {
      // A specific fixture (More Markets +N or a match deep-link) → open its
      // detail view with the full market book.
      void loadLeagueMatches(fullLeagueName, sport, preselect, matchId);
    } else {
      // A league menu click (England → Premier League) → show that league's
      // upcoming matches as the standard MatchCard board.
      void openLeagueBoard(fullLeagueName, sport);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const handleSideBetsClick = (match: any) => {
    // Encode the open state in the URL so HOME/back returns to the feed.
    // Stash the tapped fixture so the load effect opens on it immediately.
    pendingPreselectRef.current = match as HomeMatch;
    const params = new URLSearchParams();
    if (match?.sport) params.set("sport", String(match.sport));
    if (match?.league) params.set("l", String(match.league));
    const mid = match?.id ?? match?.eventId;
    if (mid) params.set("m", String(mid));
    router.push(`${pathname}?${params.toString()}`);
  };

  const handleMatchClick = (match: any) => {
    setSelectedMatch(match);
  };

  // Matches shown in the middle panel: prefer the sidebar-loaded batch (all
  // real/placeholder matches for that league), otherwise fall back to filtering
  // the small hard-coded `matches` list by the selected league.
  const leagueMatches = sidebarMatches.length > 0
    ? sidebarMatches
    : selectedLeague
      ? matches.filter(m => m.league === selectedLeague)
      : [];

  // LEAGUE BOARD view — a sidebar league click renders the league's upcoming
  // matches as the same MatchCard feed used on the home board (identical card
  // style: Match Result 1/X/2, Double chance, Both Score, +N). Rendered before
  // the single-match detail so tapping +N here still opens that match.
  if (leagueBoardName && !showDetailedView) {
    return (
      <div className="flex min-h-[calc(100vh-120px)]">
        <LeftSidebarSports />

        <div className="flex-1 min-w-0 overflow-hidden" style={{ background: "var(--mezzo-bg-primary)" }}>
          {/* League header */}
          <div
            className="flex items-center justify-between px-4 py-3 border-b"
            style={{ background: "var(--mezzo-bg-secondary)", borderColor: "var(--mezzo-border)" }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <img src={leagueFlagFor(leagueBoardName)} alt="" className="w-5 h-3.5 rounded-sm" />
              <h2 className="text-sm font-bold text-[var(--mezzo-accent-green)] truncate">
                {leagueBoardName}
              </h2>
            </div>
            <button
              onClick={() => {
                loadedLeagueKeyRef.current = null;
                router.push("/");
              }}
              className="text-xs text-gray-400 hover:text-white shrink-0"
            >
              ← Home
            </button>
          </div>

          {/* Column headers — same as the home board (desktop only) */}
          <div
            className="hidden lg:flex items-center px-4 py-2 text-xs text-gray-500 font-medium"
            style={{ background: "var(--mezzo-bg-secondary)" }}
          >
            <div className="flex-1">Match Result</div>
            <div className="w-[140px] text-center"></div>
            <div className="w-24 text-right"></div>
          </div>

          <div className="overflow-auto max-h-[calc(100vh-240px)]">
            {leagueLoading && leagueBoardMatches.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-gray-400">Loading matches…</div>
            ) : leagueBoardMatches.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-gray-400">
                No upcoming matches for this league right now.
              </div>
            ) : (
              leagueBoardMatches.map((match, index) => (
                <MatchCard
                  key={`league-${match.homeTeam}-${match.awayTeam}-${index}`}
                  {...match}
                  onSideBetsClick={() => handleSideBetsClick(match)}
                />
              ))
            )}
          </div>
        </div>

        <Betslip />
      </div>
    );
  }

  if (showDetailedView && selectedMatch) {
    return (
      <div className="flex flex-col md:flex-row min-h-[calc(100vh-120px)]">
        <LeftSidebarSports />

        {/* Middle Panel - League Matches
            <md: full-width, limited height with internal scroll so the
                 right panel (betting markets) shows underneath it.
            md–xl: progressively wider as the viewport allows, leaving
                   enough room for the right panel on iPad/Nest Hub.
            xl+: fixed 420px to match the pre-existing desktop design. */}
        <aside
          className="hidden md:block md:w-[220px] lg:w-[250px] xl:w-[280px] flex-shrink-0 md:border-r"
          style={{ background: "var(--mezzo-bg-primary)", borderColor: "var(--mezzo-border)" }}
        >
          <div className="p-3 flex items-center justify-between" style={{ background: "var(--mezzo-bg-tertiary)" }}>
            <h2 className="text-sm font-bold text-[var(--mezzo-accent-green)] truncate pr-2">{selectedLeague}</h2>
            <button
              onClick={() => {
                // Clearing the query closes the drill-down via the URL sync
                // effect (keeps HOME / back / this button all consistent).
                loadedLeagueKeyRef.current = null;
                if (searchParams.toString()) router.replace(pathname);
                else {
                  setShowDetailedView(false);
                  setSidebarMatches([]);
                  setSelectedMatch(null);
                  setSelectedLeague("");
                }
              }}
              className="text-xs text-gray-400 hover:text-white shrink-0"
            >
              ← Back
            </button>
          </div>

          <div className="overflow-auto max-h-[320px] md:max-h-none md:h-[calc(100vh-180px)]">
            {leagueLoading && leagueMatches.length === 0 && (
              <div className="px-3 py-8 text-center text-xs text-gray-400">
                Loading matches…
              </div>
            )}
            {!leagueLoading && leagueMatches.length === 0 && (
              <div className="px-3 py-8 text-center text-xs text-gray-400">
                No upcoming matches for this league right now.
              </div>
            )}
            {leagueMatches.map((match, index) => (
              <div
                key={index}
                className={`border-b transition-colors ${
                  selectedMatch.homeTeam === match.homeTeam ? "bg-[var(--mezzo-bg-tertiary)]" : "hover:bg-[var(--mezzo-hover)]"
                }`}
                style={{ borderColor: "var(--mezzo-border)" }}
              >
                <div className="px-3 py-2.5">
                  <div className="flex items-center justify-between text-xs text-gray-400 mb-2">
                    <div className="flex items-center gap-2">
                      <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20">
                        <path d="M10 2a8 8 0 100 16 8 8 0 000-16zm0 14a6 6 0 110-12 6 6 0 010 12z"/>
                      </svg>
                      <span className="text-[var(--mezzo-accent-green)]">{match.league}</span>
                    </div>
                    <span>{match.date} {match.time}</span>
                  </div>

                  <div
                    className="font-semibold text-sm mb-2 cursor-pointer hover:text-[var(--mezzo-accent-green)] transition-colors"
                    onClick={() => handleMatchClick(match)}
                  >
                    {match.homeTeam} V {match.awayTeam}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {selectedSport.mainSelections.map((sel) => {
                      const value =
                        sel.pick === "home" ? match.odds.home
                        : sel.pick === "draw" ? match.odds.draw
                        : match.odds.away;
                      // Thread real 1x2 selection ids through so slips added
                      // from the drill-down resolve in the cashier flow.
                      const selId =
                        sel.pick === "home" ? match.selectionIds?.home
                        : sel.pick === "draw" ? match.selectionIds?.draw
                        : match.selectionIds?.away;
                      return (
                        <OddsButton
                          key={sel.code}
                          homeTeam={match.homeTeam}
                          awayTeam={match.awayTeam}
                          league={match.league}
                          date={match.date}
                          time={match.time}
                          market={selectedSport.mainMarketName}
                          selection={sel.code}
                          odds={value}
                          selectionId={selId ?? undefined}
                          eventId={match.eventId ?? match.id}
                          marketId={match.marketId ?? undefined}
                          className="px-2.5 py-1 rounded text-xs hover:opacity-80 transition-opacity"
                          style={{ background: "var(--mezzo-bg-card)" }}
                          onClick={() => handleMatchClick(match)}
                        >
                          <span className="text-[9px] text-gray-500 mr-1">{sel.code}</span>
                          <span className="font-bold text-[var(--mezzo-accent-green)]">{value.toFixed(2)}</span>
                        </OddsButton>
                      );
                    })}
                    <button
                      onClick={(e) => { e.stopPropagation(); handleSideBetsClick(match); }}
                      className="px-2.5 py-1 rounded text-xs font-bold hover:opacity-80 transition-opacity ml-auto"
                      style={{ background: "var(--mezzo-accent-green)", color: "#000" }}
                    >
                      +{match.sideBets}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </aside>

        {/* Right Panel - Detailed Betting Markets (clean reference layout) */}
        <div className="flex-1 min-w-0" style={{ background: "var(--mezzo-bg-primary)" }}>
          <div className="overflow-auto max-h-[calc(100vh-120px)] md:h-[calc(100vh-120px)]">
            {/* Mobile back bar — the desktop league aside is hidden on phones,
                so this gives the same "← Back" affordance to close the detail. */}
            <div
              className="md:hidden flex items-center gap-2 px-3 py-2.5 border-b"
              style={{ background: "var(--mezzo-bg-tertiary)", borderColor: "var(--mezzo-border)" }}
            >
              <button
                onClick={() => {
                  loadedLeagueKeyRef.current = null;
                  if (searchParams.toString()) router.replace(pathname);
                  else {
                    setShowDetailedView(false);
                    setSidebarMatches([]);
                    setSelectedMatch(null);
                    setSelectedLeague("");
                  }
                }}
                className="inline-flex items-center gap-1 text-sm text-gray-300 hover:text-white"
              >
                ← Back
              </button>
            </div>

            <MatchMarketView
              homeTeam={selectedMatch.homeTeam}
              awayTeam={selectedMatch.awayTeam}
              league={selectedMatch.league}
              leagueFlag={selectedMatch.leagueFlag}
              date={selectedMatch.date}
              time={selectedMatch.time}
              status={detail?.status}
              homeScore={detail?.home_score}
              awayScore={detail?.away_score}
              minute={detail?.minute}
              markets={detailMarkets}
              eventId={
                selectedMatch.eventId
                  ? String(selectedMatch.eventId)
                  : selectedMatch.id
                  ? String(selectedMatch.id)
                  : undefined
              }
              loading={detailMarkets.length === 0}
            />
          </div>
        </div>

        <Betslip />
      </div>
    );
  }


  return (
    <div className="flex min-h-[calc(100vh-120px)]">
      <LeftSidebarSports />

      {/* Main Content — grows naturally so the PAGE scrolls the matches feed,
          while the left sidebar and the betslip are sticky (see their own
          components) and therefore stay visually fixed as you scroll. */}
      <div className="flex-1 min-w-0 overflow-hidden" style={{ background: "var(--mezzo-bg-primary)" }}>
        {/* Mobile main nav tabs — rendered ABOVE the banner on phones/tablets
            so the mobile layout mirrors the desktop header (whose primary nav
            sits above the banner). Hidden on `lg+` so the desktop nav row in
            `Header` stays the single source of truth on desktop. */}
        <MobileMainNavTabs />

        {/* Banner Slider — dynamic when configured in admin, static fallback otherwise */}
        <div className="p-2 sm:p-4">
          {!bannersLoaded ? (
            // Neutral placeholder (same dimensions) shown until the banner fetch
            // resolves — prevents the static fallback from flashing before the
            // configured carousel banner appears.
            <div
              className="h-24 sm:h-32 md:h-40 rounded-lg animate-pulse"
              style={{ background: "var(--mezzo-bg-secondary)" }}
            />
          ) : banners.length > 0 ? (
            <div className="relative h-24 sm:h-32 md:h-40 rounded-lg overflow-hidden">
              {banners.map((banner, idx) => (
                <div
                  key={banner.id ?? idx}
                  className="absolute inset-0 transition-opacity duration-700"
                  style={{ opacity: idx === bannerIdx ? 1 : 0 }}
                >
                  {banner.image_url ? (
                    <img
                      src={banner.image_url}
                      alt={banner.title}
                      // Above-the-fold hero → prioritise for a faster LCP.
                      fetchPriority="high"
                      decoding="async"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div
                      className="w-full h-full"
                      style={{ background: "linear-gradient(135deg, var(--mezzo-accent-green) 0%, var(--mezzo-accent-yellow) 100%)" }}
                    />
                  )}
                  {/* Text overlay — only for promo-style banners that carry a
                      description or CTA. Complete artwork banners (image only)
                      render clean, with no scrim or redundant caption. */}
                  {(banner.description || banner.cta_url) && (
                    <div className="absolute inset-0 flex items-center px-3 sm:px-6 md:px-8 gap-3 bg-black/20">
                      <div className="min-w-0">
                        <h2 className="text-base sm:text-xl md:text-3xl font-bold text-white mb-1 sm:mb-2 leading-tight drop-shadow">
                          {banner.title}
                        </h2>
                        {banner.description && (
                          <p className="text-[11px] sm:text-sm md:text-lg text-white/90 leading-tight drop-shadow">
                            {banner.description}
                          </p>
                        )}
                        {banner.cta_url && (
                          <a
                            href={banner.cta_url}
                            className="mt-1 sm:mt-2 inline-block text-xs sm:text-sm font-semibold px-3 py-1 rounded text-black"
                            style={{ background: "var(--mezzo-accent-yellow)" }}
                          >
                            Bet Now
                          </a>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}
              {/* Dot indicators */}
              {banners.length > 1 && (
                <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex gap-1.5 z-10">
                  {banners.map((_, idx) => (
                    <button
                      key={idx}
                      onClick={() => setBannerIdx(idx)}
                      className="w-1.5 h-1.5 rounded-full transition-all"
                      style={{ background: idx === bannerIdx ? "#fff" : "rgba(255,255,255,0.45)" }}
                      aria-label={`Banner ${idx + 1}`}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div
              className="relative h-24 sm:h-32 md:h-40 rounded-lg overflow-hidden"
              style={{ background: "linear-gradient(135deg, var(--mezzo-accent-green) 0%, var(--mezzo-accent-yellow) 100%)" }}
            >
              <div className="absolute inset-0 flex items-center justify-between px-3 sm:px-6 md:px-8 gap-3">
                <div className="min-w-0">
                  <h2 className="text-base sm:text-xl md:text-3xl font-bold text-white mb-1 sm:mb-2 leading-tight">
                    {brandingCfg?.static_banner_title || "WIN UP TO 360,000"}
                  </h2>
                  <p className="text-[11px] sm:text-sm md:text-lg text-white/80 leading-tight">
                    {brandingCfg?.static_banner_subtitle || "EVERY SECOND ON FASTKENO"}
                  </p>
                </div>
                {(brandingCfg?.static_banner_image_url || "https://ext.same-assets.com/1203561035/2427311734.jpeg") && (
                  <img
                    src={brandingCfg?.static_banner_image_url || "https://ext.same-assets.com/1203561035/2427311734.jpeg"}
                    alt="Promo"
                    decoding="async"
                    className="h-16 sm:h-24 md:h-32 w-auto object-contain shrink-0"
                  />
                )}
              </div>
            </div>
          )}
        </div>

        {/* Home game rail — replaces the old UPCOMING / TOP LEAGUES tab
            toggle. A horizontally-scrollable rail of available games; tapping
            one deep-launches it on the Games page (existing launch flow). */}
        <HomeGamesStrip games={homeGames} loading={homeGamesLoading} />

        {/* Upcoming matches feed — now always shown (no tab toggle). The
            `upcoming` list already spans every league (top leagues included);
            the time filters (Today/Tomorrow/This Week/Calendar) and Load More
            control are unchanged, so today's + weekly fixtures stay reachable. */}
        {/* Column Headers — only shown when MatchCard renders its desktop
            single-row layout (lg+). Below lg the stacked grid is used. */}
        <div
          className="hidden lg:flex items-center px-4 py-2 text-xs text-gray-500 font-medium"
          style={{ background: "var(--mezzo-bg-secondary)" }}
        >
          <div className="flex-1">Match Result</div>
          <div className="w-[140px] text-center"></div>
          <div className="w-24 text-right"></div>
        </div>

        {/* Horizontal sports navigation — above the date filter. Selecting a
            sport drives the league chips and the board below. */}
        <HomeSportsNav
          sports={sportsCatalog}
          selectedKey={selectedSport.key}
          onSelect={selectHomeSport}
          search={search}
          onSearchChange={setSearch}
          searchOpen={searchOpen}
          onToggleSearch={() => setSearchOpen((v) => !v)}
        />

        <TimeFilterBar
          value={upcomingFilter}
          calendarDate={upcomingCalendar}
          onChange={setUpcomingFilter}
          onCalendarChange={setUpcomingCalendar}
          total={boardMatches.length}
          visible={upcomingFeed.length}
        />

        {/* Dynamic league filter — below the date filter. Chips reflect the
            leagues available for the selected sport; selecting one narrows the
            board. "All Leagues" / "Top Leagues" are the two quick filters. */}
        <HomeLeagueFilter
          leagues={displayLeagues}
          mode={leagueMode}
          activeLeague={activeLeague}
          onAll={() => {
            setLeagueMode("all");
            setActiveLeague("");
          }}
          onTop={() => {
            setLeagueMode("top");
            setActiveLeague("");
          }}
          onLeague={(full) => setActiveLeague(full)}
        />
        {/* Horizontal LIVE NOW strip — directly below the date filter. Shows
            only when live fixtures exist; hidden otherwise. */}
        <HomeLiveRail />
        <div>
          {upcomingFeed.length === 0 ? (
            <EmptyRow />
          ) : (
            <>
              {upcomingIsFallback && (
                <div className="px-4 py-2 text-xs text-gray-400">
                  No matches for the selected filter — showing all upcoming
                  matches.
                </div>
              )}
              {upcomingFeed.slice(0, upcomingVisible).map((match, index) => (
                <MatchCard
                  key={`${match.homeTeam}-${match.awayTeam}-${index}`}
                  {...match}
                  onSideBetsClick={() => handleSideBetsClick(match)}
                />
              ))}
              {upcomingFeed.length > upcomingVisible && (
                <div className="p-3 text-center">
                  <button
                    type="button"
                    onClick={() => setUpcomingVisible(upcomingFeed.length)}
                    className="px-6 py-2 rounded text-sm font-bold hover:opacity-80 transition-opacity"
                    style={{ background: "var(--mezzo-accent-green)", color: "#000" }}
                  >
                    Load More
                  </button>
                </div>
              )}
            </>
          )}

          {/* Popular Games — admin-curated grid (Settings → General → Popular
              Games). Sits inside the feed's scroll area, below the matches /
              Load More and above the footer, so it's always reachable. */}
          <HomePopularGames popular={homePopular} loading={homeGamesLoading} />
        </div>
      </div>

      <Betslip />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Small shared subcomponents
// ---------------------------------------------------------------------------

interface HomeSportsNavProps {
  sports: Sport[];
  selectedKey: string;
  onSelect: (s: Sport) => void;
  search: string;
  onSearchChange: (v: string) => void;
  searchOpen: boolean;
  onToggleSearch: () => void;
}

/**
 * Horizontal sports navigation shown above the date filter. A search toggle
 * on the left, then one tab per available sport (icons + names reused from the
 * shared sports catalog). The selected sport carries a green underline that
 * moves with the selection. Horizontally scrollable on small screens.
 */
function HomeSportsNav({
  sports,
  selectedKey,
  onSelect,
  search,
  onSearchChange,
  searchOpen,
  onToggleSearch,
}: HomeSportsNavProps) {
  return (
    <div
      className="flex items-center gap-1 px-2 border-b overflow-x-auto hide-scrollbar"
      style={{
        background: "var(--mezzo-bg-secondary)",
        borderColor: "var(--mezzo-border)",
      }}
    >
      {searchOpen ? (
        <div className="flex items-center gap-1 shrink-0 py-1.5 pl-1">
          <Search className="w-4 h-4 text-gray-400 shrink-0" aria-hidden="true" />
          <input
            autoFocus
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search team / league"
            // Inline outline/box-shadow:none overrides the global yellow
            // `*:focus-visible` ring for this field only (no focus highlight).
            style={{ outline: "none", boxShadow: "none" }}
            className="w-36 bg-transparent text-xs text-white placeholder-gray-500 outline-none focus:outline-none focus-visible:outline-none"
          />
          <button
            type="button"
            onClick={onToggleSearch}
            className="shrink-0 text-gray-400 hover:text-white text-xs px-1"
            aria-label="Close search"
          >
            ✕
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={onToggleSearch}
          aria-label="Search"
          className="shrink-0 p-2 text-gray-400 hover:text-white"
        >
          <Search className="w-4 h-4" />
        </button>
      )}

      {sports.map((s) => {
        const active = s.key === selectedKey;
        return (
          <button
            key={s.key}
            type="button"
            onClick={() => onSelect(s)}
            className={`shrink-0 flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold whitespace-nowrap border-b-2 transition-colors ${
              active ? "text-white" : "text-gray-400 hover:text-white border-transparent"
            }`}
            style={active ? { borderColor: "var(--mezzo-accent-green)" } : undefined}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={s.icon} alt="" className="w-4 h-4" aria-hidden="true" />
            <span>{s.fullName}</span>
          </button>
        );
      })}
    </div>
  );
}

interface HomeLeagueFilterProps {
  leagues: string[];
  mode: LeagueMode;
  activeLeague: string;
  onAll: () => void;
  onTop: () => void;
  onLeague: (full: string) => void;
}

/**
 * Dynamic league filter shown directly below the date filter. "All Leagues"
 * and "Top Leagues" are the two quick filters (stacked in the first column);
 * the remaining chips are the leagues for the current mode — the full catalog
 * for "All Leagues", only the curated majors for "Top Leagues". Laid out as a
 * two-row grid that scrolls HORIZONTALLY, so even 100+ leagues never become a
 * tall vertical wall.
 */
function HomeLeagueFilter({
  leagues,
  mode,
  activeLeague,
  onAll,
  onTop,
  onLeague,
}: HomeLeagueFilterProps) {
  const labelFor = (full: string) =>
    full.includes(" - ") ? full.split(" - ").slice(1).join(" - ") : full;

  const chip = (
    reactKey: string,
    label: string,
    isActive: boolean,
    onClick: () => void,
  ) => (
    <button
      key={reactKey}
      type="button"
      onClick={onClick}
      title={label}
      className="px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors max-w-[200px] truncate"
      style={
        isActive
          ? { background: "var(--mezzo-accent-green)", color: "#000" }
          : {
              background: "var(--mezzo-bg-tertiary)",
              color: "#d1d5db",
              border: "1px solid var(--mezzo-border)",
            }
      }
    >
      {label}
    </button>
  );

  return (
    <div
      className="overflow-x-auto hide-scrollbar border-b px-3 py-2"
      style={{
        background: "var(--mezzo-bg-primary)",
        borderColor: "var(--mezzo-border)",
      }}
    >
      {/* Two-row grid, column-flow: col 1 = All Leagues over Top Leagues, then
          the league chips fill the remaining columns and scroll sideways. */}
      <div className="grid grid-flow-col grid-rows-2 auto-cols-max gap-2 w-max">
        {chip("all", "All Leagues", mode === "all" && !activeLeague, onAll)}
        {chip("top", "Top Leagues", mode === "top" && !activeLeague, onTop)}
        {leagues.map((full) =>
          chip(full, labelFor(full), activeLeague === full, () => onLeague(full)),
        )}
      </div>
    </div>
  );
}

interface TimeFilterBarProps {
  value: TimeFilter;
  calendarDate: string;
  onChange: (v: TimeFilter) => void;
  onCalendarChange: (d: string) => void;
  total: number;
  visible: number;
}

function TimeFilterBar({
  value,
  calendarDate,
  onChange,
  onCalendarChange,
  total,
  visible,
}: TimeFilterBarProps) {
  const filterOptions: { key: TimeFilter; label: string }[] = [
    { key: "week", label: "This Week" },
    { key: "today", label: "Today" },
    { key: "tomorrow", label: "Tomorrow" },
  ];

  // Named upcoming days: the 5 days AFTER tomorrow (today+2 … today+6),
  // each labelled by its weekday name (e.g. "Friday"). Selecting one drives
  // the existing single-day "calendar" filter with that day's ISO date, so no
  // new filtering logic is needed. Computed once per mount (stable for the day).
  const dayOptions = useMemo(() => {
    const base = new Date();
    base.setHours(0, 0, 0, 0);
    const opts: { iso: string; label: string }[] = [];
    for (let i = 2; i <= 6; i++) {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
        d.getDate(),
      ).padStart(2, "0")}`;
      opts.push({ iso, label: d.toLocaleDateString(undefined, { weekday: "long" }) });
    }
    return opts;
  }, []);
  const dayIsoSet = useMemo(() => new Set(dayOptions.map((o) => o.iso)), [dayOptions]);
  // The Calendar ("pick date") button owns any custom date that is NOT one of
  // the named-day presets above.
  const calendarIsCustom = value === "calendar" && !!calendarDate && !dayIsoSet.has(calendarDate);

  const dateInputRef = useRef<HTMLInputElement | null>(null);

  // Programmatically open the native date picker. `showPicker()` is the
  // modern API (Chrome 99+, Firefox 101+, Safari 16.4+); we fall back to
  // `focus + click` on older browsers. This is the reliable way to open
  // the picker from a button click — overlay <input> tricks are blocked
  // by several browsers when the input is hidden.
  const openDatePicker = () => {
    const el = dateInputRef.current;
    if (!el) return;
    try {
      if (typeof (el as HTMLInputElement & { showPicker?: () => void }).showPicker === "function") {
        (el as HTMLInputElement & { showPicker: () => void }).showPicker();
        return;
      }
    } catch {
      /* some browsers throw if the input isn't user-focused; fall through */
    }
    el.focus();
    el.click();
  };

  return (
    <div
      className="flex items-center gap-2 px-3 py-2 border-b overflow-x-auto"
      style={{
        background: "var(--mezzo-bg-secondary)",
        borderColor: "var(--mezzo-border)",
      }}
    >
      {filterOptions.map((opt) => {
        const active = value === opt.key;
        return (
          <button
            key={opt.key}
            type="button"
            onClick={() => onChange(opt.key)}
            className="shrink-0 px-3 py-1.5 rounded text-xs font-semibold transition-colors"
            style={{
              background: active
                ? "var(--mezzo-accent-yellow)"
                : "var(--mezzo-bg-tertiary)",
              color: active ? "#000" : "#d1d5db",
            }}
          >
            {opt.label}
          </button>
        );
      })}

      {/* Named upcoming days (Friday, Saturday, …) — each selects that single
          day via the existing "calendar" day filter. */}
      {dayOptions.map((opt) => {
        const active = value === "calendar" && calendarDate === opt.iso;
        return (
          <button
            key={opt.iso}
            type="button"
            onClick={() => {
              onCalendarChange(opt.iso);
              onChange("calendar");
            }}
            className="shrink-0 px-3 py-1.5 rounded text-xs font-semibold transition-colors"
            style={{
              background: active
                ? "var(--mezzo-accent-yellow)"
                : "var(--mezzo-bg-tertiary)",
              color: active ? "#000" : "#d1d5db",
            }}
          >
            {opt.label}
          </button>
        );
      })}

      <button
        type="button"
        onClick={openDatePicker}
        className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition-colors cursor-pointer"
        style={{
          background: calendarIsCustom
            ? "var(--mezzo-accent-yellow)"
            : "var(--mezzo-bg-tertiary)",
          color: calendarIsCustom ? "#000" : "#d1d5db",
        }}
      >
        <CalendarIcon className="w-3.5 h-3.5" />
        <span>
          {calendarIsCustom
            ? new Date(calendarDate).toLocaleDateString(undefined, {
                day: "2-digit",
                month: "short",
              })
            : "Calendar"}
        </span>
      </button>

      {/*
        Hidden date input used only as the target for `showPicker()`. It is
        kept focusable (not `display: none`) so browsers can anchor the
        native picker next to the Calendar button.
      */}
      <input
        ref={dateInputRef}
        type="date"
        value={calendarDate}
        onChange={(e) => {
          onCalendarChange(e.target.value);
          onChange(e.target.value ? "calendar" : "week");
        }}
        aria-hidden="true"
        tabIndex={-1}
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: "hidden",
          clip: "rect(0 0 0 0)",
          whiteSpace: "nowrap",
          border: 0,
          opacity: 0,
          pointerEvents: "none",
        }}
      />

      <div className="ml-auto shrink-0 text-[11px] text-gray-400 pl-2">
        {visible} of {total}
      </div>
    </div>
  );
}

function EmptyRow() {
  return (
    <div
      className="px-4 py-6 text-sm text-center text-gray-400"
      style={{ background: "var(--mezzo-bg-primary)" }}
    >
      No matches match the selected time filter.
    </div>
  );
}
