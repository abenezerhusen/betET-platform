/**
 * SETTLEMENT DRY-RUN (read-only, no money moves, no DB writes).
 *
 * Proves that our EXISTING, unmodified grader (`market-grading.gradeSelection`)
 * can settle every market family we publish, using a real SportMonks fixture's
 * final score. This is the verification the trial exists for — it NEVER touches
 * sports_selections, sportsbook_bets or wallets.
 *
 * It also surfaces the STAT-BASED markets (corners, cards) with their raw
 * SportMonks values and an explicit note that these are NOT settleable by the
 * current score-only engine — matching the compatibility analysis — so the
 * evaluator sees exactly where custom grading would be required.
 */

import { gradeSelection, type GradeResult } from '../providers/market-grading';
import { extractSettlementScores } from './sportmonks.mapper';
import { SM_STAT_TYPE, type SmFixture, type SmStatistic } from './sportmonks.types';

export interface MarketGradeLine {
  market_type: string;
  market_label: string;
  selections: Array<{ label: string; result: GradeResult | null }>;
  settleable: boolean;
}

export interface StatMarketNote {
  market: string;
  home_value: number | null;
  away_value: number | null;
  total: number | null;
  settleable_by_current_engine: false;
  note: string;
}

export interface SettlementPreview {
  fixture_id: number;
  name: string | null;
  state: string | null;
  finished: boolean;
  result_info: string | null;
  scores: {
    regulation: { home: number | null; away: number | null };
    current: { home: number | null; away: number | null };
    first_half: { home: number | null; away: number | null };
    used_for_settlement: { home: number | null; away: number | null };
    extra_time_played: boolean;
  };
  score_markets: MarketGradeLine[];
  stat_markets: StatMarketNote[];
  summary: {
    score_markets_total: number;
    score_markets_settleable: number;
    all_score_markets_settleable: boolean;
  };
}

function statValue(stats: SmStatistic[] | undefined, typeId: number, side: 'home' | 'away'): number | null {
  const row = (stats ?? []).find((s) => s.type_id === typeId && s.location === side);
  const v = row?.data?.value;
  return typeof v === 'number' ? v : null;
}

/** Build the dry-run settlement preview for a finished fixture. */
export function buildSettlementPreview(fixture: SmFixture): SettlementPreview {
  const sc = extractSettlementScores(fixture);
  const finished = ['FT', 'AET', 'FT_PEN', 'AWARDED'].includes(
    (fixture.state?.developer_name ?? '').toUpperCase()
  );
  const h = sc.settlement.home;
  const a = sc.settlement.away;

  const lines: MarketGradeLine[] = [];
  const grade = (
    marketType: string,
    marketLabel: string,
    labels: string[]
  ): void => {
    if (h === null || a === null) {
      lines.push({
        market_type: marketType,
        market_label: marketLabel,
        selections: labels.map((l) => ({ label: l, result: null })),
        settleable: false,
      });
      return;
    }
    const selections = labels.map((label) => ({
      label,
      result: gradeSelection(marketType, label, h, a),
    }));
    lines.push({
      market_type: marketType,
      market_label: marketLabel,
      selections,
      settleable: selections.every((s) => s.result !== null),
    });
  };

  // Exercise every market family our normalizer/grader supports.
  grade('1x2', 'Full Time Result', ['Home', 'Draw', 'Away']);
  grade('double_chance', 'Double Chance', ['Home or Draw', 'Home or Away', 'Draw or Away']);
  grade('dnb', 'Draw No Bet', ['Home', 'Away']);
  grade('btts', 'Both Teams to Score', ['Yes', 'No']);
  grade('over_under_2_5', 'Over/Under 2.5', ['Over', 'Under']);
  grade('ou:1.5', 'Over/Under 1.5', ['Over 1.5', 'Under 1.5']);
  grade('ou:3.5', 'Over/Under 3.5', ['Over 3.5', 'Under 3.5']);
  grade('ah:-1', 'Asian Handicap -1 (Home)', ['Home -1', 'Away +1']);
  grade('ah:0.5', 'Asian Handicap +0.5 (Home)', ['Home +0.5', 'Away -0.5']);
  grade('eh:-1', 'European Handicap -1 (Home)', ['Home', 'Draw', 'Away']);
  grade('tt_home:1.5', 'Home Team Total 1.5', ['Over 1.5', 'Under 1.5']);
  grade('tt_away:1.5', 'Away Team Total 1.5', ['Over 1.5', 'Under 1.5']);
  if (h !== null && a !== null) {
    grade('correct_score', 'Correct Score', [`${h}-${a}`, `${h + 1}-${a}`]);
    grade('exact_goals', 'Total Goals Band', [`${h + a}`, `${h + a}+`]);
  }

  // Stat-based markets: show raw SportMonks values + the explicit limitation.
  const stats = fixture.statistics;
  const statMarkets: StatMarketNote[] = [];
  const addStat = (market: string, typeId: number, note: string) => {
    const hv = statValue(stats, typeId, 'home');
    const av = statValue(stats, typeId, 'away');
    statMarkets.push({
      market,
      home_value: hv,
      away_value: av,
      total: hv !== null && av !== null ? hv + av : null,
      settleable_by_current_engine: false,
      note,
    });
  };
  addStat(
    'Total Corners',
    SM_STAT_TYPE.CORNERS,
    'Data present, but our engine grades from score only. Needs new stat-based grading + absent-vs-zero handling.'
  );
  addStat(
    'Total Cards (yellow)',
    SM_STAT_TYPE.YELLOWCARDS,
    'Data present; VAR card rescinds not modelled. Needs new stat-based grading.'
  );

  const settleableCount = lines.filter((l) => l.settleable).length;
  return {
    fixture_id: fixture.id,
    name: fixture.name ?? null,
    state: fixture.state?.developer_name ?? null,
    finished,
    result_info: fixture.result_info ?? null,
    scores: {
      regulation: sc.regulation,
      current: sc.current,
      first_half: sc.firstHalf,
      used_for_settlement: sc.settlement,
      extra_time_played: sc.extraTimePlayed,
    },
    score_markets: lines,
    stat_markets: statMarkets,
    summary: {
      score_markets_total: lines.length,
      score_markets_settleable: settleableCount,
      all_score_markets_settleable: finished && settleableCount === lines.length,
    },
  };
}
