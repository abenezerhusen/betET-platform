/**
 * SETTLEMENT BACK-TEST (read-only, no writes, no money).
 *
 * Replays many REAL finished SportMonks fixtures through the existing grader
 * (via buildSettlementPreview) and aggregates the evidence that answers the
 * trial's core question: can we reliably settle our markets on SportMonks data?
 *
 * Measured:
 *   - how many finished fixtures FULLY settle every score-market family,
 *   - per-market-family settle rate,
 *   - extra-time divergence (regulation 90' vs CURRENT — the knockout trap),
 *   - score-type availability (regulation score present),
 *   - stat availability for corners/cards (the absent-vs-zero risk),
 *   - a sample of any ungradeable selections for inspection,
 *   - a per-league breakdown.
 */

import type { SportmonksClient } from './sportmonks.client';
import { buildSettlementPreview } from './sportmonks.settlement-preview';
import type { SmFixture } from './sportmonks.types';

const FINISHED = new Set(['FT', 'AET', 'FT_PEN', 'AWARDED']);

export interface BacktestInput {
  /** Inclusive YYYY-MM-DD range. */
  from: string;
  to: string;
  /** Comma-joined SportMonks league ids to filter (optional). */
  leagueIds?: string;
  /** Hard cap on finished fixtures evaluated. */
  maxFixtures?: number;
}

export interface BacktestResult {
  window: { from: string; to: string; league_ids: string | null };
  totals: {
    fixtures_seen: number;
    finished_evaluated: number;
    fully_settleable: number;
    fully_settleable_pct: number;
    extra_time_matches: number;
    regulation_score_present: number;
    regulation_score_present_pct: number;
    corners_present: number;
    corners_present_pct: number;
    cards_present: number;
    cards_present_pct: number;
  };
  per_market: Array<{ market_type: string; settleable: number; total: number; pct: number }>;
  per_league: Array<{ league: string; finished: number; fully_settleable: number }>;
  ungradeable_samples: Array<{ fixture_id: number; market_type: string; label: string }>;
  sample_rows: Array<{
    fixture_id: number;
    name: string | null;
    state: string | null;
    regulation: string;
    current: string;
    extra_time: boolean;
    settleable: string;
  }>;
}

function* eachDate(from: string, to: string): Generator<string> {
  const start = new Date(from + 'T00:00:00Z');
  const end = new Date(to + 'T00:00:00Z');
  for (let d = start; d <= end; d = new Date(d.getTime() + 86400000)) {
    yield d.toISOString().slice(0, 10);
  }
}

export async function runSettlementBacktest(
  client: SportmonksClient,
  input: BacktestInput
): Promise<BacktestResult> {
  const maxFixtures = input.maxFixtures ?? 200;
  const marketAgg = new Map<string, { settleable: number; total: number }>();
  const leagueAgg = new Map<string, { finished: number; fully: number }>();
  const ungradeable: BacktestResult['ungradeable_samples'] = [];
  const samples: BacktestResult['sample_rows'] = [];

  let fixturesSeen = 0;
  let finishedEvaluated = 0;
  let fullySettleable = 0;
  let extraTime = 0;
  let regulationPresent = 0;
  let cornersPresent = 0;
  let cardsPresent = 0;

  for (const date of eachDate(input.from, input.to)) {
    if (finishedEvaluated >= maxFixtures) break;
    let fixtures: SmFixture[];
    try {
      fixtures = await client.getFixturesByDate(date, {
        include: 'scores;participants;state;league;statistics',
        perPage: 100,
        leagueIds: input.leagueIds,
      });
    } catch {
      continue; // one bad day shouldn't kill the whole back-test
    }
    fixturesSeen += fixtures.length;

    for (const f of fixtures) {
      if (finishedEvaluated >= maxFixtures) break;
      if (!FINISHED.has((f.state?.developer_name ?? '').toUpperCase())) continue;
      finishedEvaluated += 1;

      const p = buildSettlementPreview(f);
      const leagueName = f.league?.name ?? 'Unknown';
      const lg = leagueAgg.get(leagueName) ?? { finished: 0, fully: 0 };
      lg.finished += 1;

      if (p.summary.all_score_markets_settleable) {
        fullySettleable += 1;
        lg.fully += 1;
      }
      leagueAgg.set(leagueName, lg);

      if (p.scores.extra_time_played) extraTime += 1;
      if (p.scores.regulation.home !== null) regulationPresent += 1;
      const corners = p.stat_markets.find((s) => s.market === 'Total Corners');
      const cards = p.stat_markets.find((s) => s.market.startsWith('Total Cards'));
      if (corners && corners.total !== null) cornersPresent += 1;
      if (cards && cards.total !== null) cardsPresent += 1;

      for (const m of p.score_markets) {
        const agg = marketAgg.get(m.market_type) ?? { settleable: 0, total: 0 };
        agg.total += 1;
        if (m.settleable) agg.settleable += 1;
        marketAgg.set(m.market_type, agg);
        if (!m.settleable) {
          for (const s of m.selections) {
            if (s.result === null && ungradeable.length < 25) {
              ungradeable.push({ fixture_id: f.id, market_type: m.market_type, label: s.label });
            }
          }
        }
      }

      // Always capture extra-time / penalty matches (the knockout path we most
      // need evidence for); fill the rest of the sample with regular matches.
      const isEt = p.scores.extra_time_played || ['AET', 'FT_PEN'].includes((p.state ?? '').toUpperCase());
      if (isEt || samples.length < 15) {
        samples.push({
          fixture_id: f.id,
          name: p.name,
          state: p.state,
          regulation: `${p.scores.regulation.home}-${p.scores.regulation.away}`,
          current: `${p.scores.current.home}-${p.scores.current.away}`,
          extra_time: p.scores.extra_time_played,
          settleable: `${p.summary.score_markets_settleable}/${p.summary.score_markets_total}`,
        });
      }
    }
  }

  const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);

  return {
    window: { from: input.from, to: input.to, league_ids: input.leagueIds ?? null },
    totals: {
      fixtures_seen: fixturesSeen,
      finished_evaluated: finishedEvaluated,
      fully_settleable: fullySettleable,
      fully_settleable_pct: pct(fullySettleable, finishedEvaluated),
      extra_time_matches: extraTime,
      regulation_score_present: regulationPresent,
      regulation_score_present_pct: pct(regulationPresent, finishedEvaluated),
      corners_present: cornersPresent,
      corners_present_pct: pct(cornersPresent, finishedEvaluated),
      cards_present: cardsPresent,
      cards_present_pct: pct(cardsPresent, finishedEvaluated),
    },
    per_market: [...marketAgg.entries()]
      .map(([market_type, a]) => ({
        market_type,
        settleable: a.settleable,
        total: a.total,
        pct: pct(a.settleable, a.total),
      }))
      .sort((x, y) => x.market_type.localeCompare(y.market_type)),
    per_league: [...leagueAgg.entries()]
      .map(([league, a]) => ({ league, finished: a.finished, fully_settleable: a.fully }))
      .sort((x, y) => y.finished - x.finished),
    ungradeable_samples: ungradeable,
    // Extra-time / penalty matches first (the knockout evidence), then regular.
    sample_rows: samples
      .sort((a, b) => Number(b.extra_time) - Number(a.extra_time))
      .slice(0, 25),
  };
}
