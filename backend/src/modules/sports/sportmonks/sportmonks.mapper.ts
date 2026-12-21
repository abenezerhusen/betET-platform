/**
 * Map a SportMonks fixture onto the EXISTING normalized shapes
 * (NormalizedEvent — the same shape the odds_api sync writes into
 * sports_events). Pure functions, no DB, no side effects.
 *
 * SCORE-TYPE DISCIPLINE (the key settlement-accuracy point):
 *   Our grader (`market-grading.ts`) settles "Full Time Result" style markets
 *   from the END-OF-REGULATION (90') score. SportMonks exposes several score
 *   types; `CURRENT` (1525) INCLUDES extra time, which would mis-settle a
 *   knockout (e.g. UCL) 1x2/totals ticket. So for settlement we prefer
 *   `2ND_HALF` (type 2 = cumulative at end of 90') and fall back to `CURRENT`
 *   only when type 2 is absent. Both are surfaced so the difference (ET) is
 *   visible during evaluation.
 */

import type { NormalizedEvent, NormalizedStatus } from '../providers/odds-api.types';
import { SM_SCORE_TYPE, type SmFixture, type SmScoreRow } from './sportmonks.types';

export interface ScorePair {
  home: number | null;
  away: number | null;
}

/** Extract {home, away} goals for a given score type_id from the scores array. */
export function scoreForType(scores: SmScoreRow[] | undefined, typeId: number): ScorePair {
  const rows = (scores ?? []).filter((s) => s.type_id === typeId);
  if (rows.length === 0) return { home: null, away: null };
  let home: number | null = null;
  let away: number | null = null;
  for (const r of rows) {
    const side = r.score?.participant;
    const goals = typeof r.score?.goals === 'number' ? r.score.goals : null;
    if (side === 'home') home = goals;
    else if (side === 'away') away = goals;
  }
  return { home, away };
}

export interface SettlementScores {
  /** End of 90' (regulation) — what FT-result markets settle on. */
  regulation: ScorePair;
  /** Final incl. extra time, excl. penalty shootout. */
  current: ScorePair;
  /** First-half (for HT markets, if ever added). */
  firstHalf: ScorePair;
  /** The score our grader should use (regulation, else current). */
  settlement: ScorePair;
  /** True when regulation and current differ → extra time was played. */
  extraTimePlayed: boolean;
}

export function extractSettlementScores(fixture: SmFixture): SettlementScores {
  const regulation = scoreForType(fixture.scores, SM_SCORE_TYPE.SECOND_HALF_CUMULATIVE);
  const current = scoreForType(fixture.scores, SM_SCORE_TYPE.CURRENT);
  const firstHalf = scoreForType(fixture.scores, SM_SCORE_TYPE.FIRST_HALF);
  const settlement =
    regulation.home !== null && regulation.away !== null ? regulation : current;
  const extraTimePlayed =
    regulation.home !== null &&
    current.home !== null &&
    (regulation.home !== current.home || regulation.away !== current.away);
  return { regulation, current, firstHalf, settlement, extraTimePlayed };
}

/** Map SportMonks fixture state → our NormalizedStatus. */
export function mapState(fixture: SmFixture): NormalizedStatus {
  const dev = (fixture.state?.developer_name ?? '').toUpperCase();
  const finished = ['FT', 'AET', 'FT_PEN', 'AWARDED'];
  const live = [
    'INPLAY_1ST_HALF',
    'INPLAY_2ND_HALF',
    'HT',
    'BREAK',
    'INPLAY_ET',
    'INPLAY_ET_2ND_HALF',
    'INPLAY_PENALTIES',
    'PEN_BREAK',
  ];
  if (finished.includes(dev)) return 'finished';
  if (live.includes(dev)) return 'live';
  if (dev === 'POSTPONED' || dev === 'DELAYED') return 'postponed';
  if (['CANCELLED', 'CANCELED', 'ABANDONED', 'WO', 'SUSPENDED'].includes(dev)) return 'cancelled';
  // Fall back to id-based mapping when developer_name is missing.
  switch (fixture.state_id) {
    case 5:
    case 7:
    case 8:
    case 17:
      return 'finished';
    case 2:
    case 3:
    case 4:
    case 6:
    case 9:
      return 'live';
    case 10:
      return 'postponed';
    case 12:
    case 14:
    case 15:
      return 'cancelled';
    default:
      return 'scheduled';
  }
}

function participantName(fixture: SmFixture, location: 'home' | 'away'): string | null {
  const p = (fixture.participants ?? []).find((x) => x.meta?.location === location);
  return (p?.name ?? '').trim() || null;
}

/**
 * Build a NormalizedEvent from a SportMonks fixture. `leagueName` lets the
 * caller pass a resolved "Country - League" label (SportMonks only gives the
 * bare league name + a country_id); when omitted the bare league name is used.
 */
export function toNormalizedEvent(
  fixture: SmFixture,
  leagueName?: string | null
): NormalizedEvent | null {
  const home = participantName(fixture, 'home');
  const away = participantName(fixture, 'away');
  if (!home || !away) return null;

  const startsAtRaw = fixture.starting_at ?? null;
  // SportMonks timestamps are UTC "YYYY-MM-DD HH:mm:ss".
  const startsAt = startsAtRaw ? new Date(startsAtRaw.replace(' ', 'T') + 'Z').toISOString() : null;
  if (!startsAt) return null;

  const status = mapState(fixture);
  const scores = extractSettlementScores(fixture);

  return {
    providerEventId: String(fixture.id),
    providerSportKey: fixture.league_id != null ? `sportmonks:league:${fixture.league_id}` : null,
    sport: 'football',
    league: (leagueName ?? fixture.league?.name ?? '').trim() || null,
    homeTeam: home,
    awayTeam: away,
    startsAt,
    status,
    // For a finished fixture, expose the regulation score (what FT markets
    // settle on); null while not finished.
    homeScore: status === 'finished' ? scores.settlement.home : null,
    awayScore: status === 'finished' ? scores.settlement.away : null,
    minute: null,
  };
}
