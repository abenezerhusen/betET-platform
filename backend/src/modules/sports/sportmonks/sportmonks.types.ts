/**
 * SportMonks Football API (v3) wire types — ONLY the fields this trial
 * integration reads. Grounded in live payloads from
 * https://api.sportmonks.com/v3/football (probed Dec 2026), not just the docs
 * (the docs contradict themselves on whether `score` is an object or array —
 * the live feed returns the object shape used below).
 *
 * Kept deliberately permissive (optional fields + index signatures) because the
 * payload varies by include set, plan and fixture state.
 */

/** One row of a fixture's `scores` include. */
export interface SmScoreRow {
  id?: number;
  fixture_id?: number;
  /** 1 = 1ST_HALF, 2 = 2ND_HALF (cumulative = end of 90'), 1525 = CURRENT. */
  type_id?: number;
  participant_id?: number;
  score?: { goals?: number | null; participant?: 'home' | 'away' | string };
  /** '1ST_HALF' | '2ND_HALF' | 'CURRENT' | 'EXTRA_TIME' | 'PENALTIES' | … */
  description?: string;
}

/** One `participants` entry; `meta.location` carries home/away. */
export interface SmParticipant {
  id?: number;
  name?: string;
  short_code?: string | null;
  image_path?: string | null;
  meta?: { location?: 'home' | 'away' | string } & Record<string, unknown>;
}

/** Fixture `state` include (match lifecycle). */
export interface SmState {
  id?: number;
  state?: string;
  name?: string;
  short_name?: string | null;
  /** 'NS' | 'FT' | 'AET' | 'FT_PEN' | 'HT' | … — the stable grading key. */
  developer_name?: string;
}

export interface SmLeague {
  id?: number;
  name?: string;
  country_id?: number;
  image_path?: string | null;
  sub_type?: string | null;
}

/** One `events` entry (goals, cards, subs, VAR …). */
export interface SmEvent {
  id?: number;
  type_id?: number;
  /** For VAR (10) and penalties (17) the specific decision. */
  sub_type_id?: number | null;
  participant_id?: number | null;
  player_id?: number | null;
  player_name?: string | null;
  related_player_id?: number | null;
  minute?: number | null;
  extra_minute?: number | null;
  /** Running score after a goal event, e.g. "1-2". */
  result?: string | null;
  info?: string | null;
  addition?: string | null;
  [k: string]: unknown;
}

/** One `statistics` entry (per team, cumulative for the match). */
export interface SmStatistic {
  id?: number;
  type_id?: number;
  participant_id?: number | null;
  /** 'home' | 'away' when present. */
  location?: 'home' | 'away' | string | null;
  /** The value lives under `data.value` in v3. */
  data?: { value?: number | null } & Record<string, unknown>;
  [k: string]: unknown;
}

export interface SmFixture {
  id: number;
  name?: string | null;
  league_id?: number;
  season_id?: number;
  starting_at?: string | null;
  /** 'YYYY-MM-DD HH:mm:ss' UTC. */
  starting_at_timestamp?: number | null;
  state_id?: number;
  result_info?: string | null;
  // Includes (present only when requested):
  scores?: SmScoreRow[];
  participants?: SmParticipant[];
  state?: SmState;
  league?: SmLeague;
  events?: SmEvent[];
  statistics?: SmStatistic[];
  periods?: unknown[];
  [k: string]: unknown;
}

export interface SmLeagueRow {
  id: number;
  name?: string;
  short_code?: string | null;
  country_id?: number;
  image_path?: string | null;
  type?: string | null;
  sub_type?: string | null;
  active?: boolean;
  last_played_at?: string | null;
}

export interface SmPagination {
  count?: number;
  per_page?: number;
  current_page?: number;
  has_more?: boolean;
  next_page?: string | null;
}

export interface SmResponse<T> {
  data?: T;
  pagination?: SmPagination;
  subscription?: unknown;
  rate_limit?: { resets_in_seconds?: number; remaining?: number; requested_entity?: string };
  message?: string;
}

/** SportMonks score type ids we care about. */
export const SM_SCORE_TYPE = {
  FIRST_HALF: 1,
  SECOND_HALF_CUMULATIVE: 2, // end of 90' (regulation)
  CURRENT: 1525, // final incl. extra time, excl. penalty shootout
  EXTRA_TIME: 48997,
  PENALTIES: 48999,
} as const;

/** SportMonks statistic type ids used by stat-based markets. */
export const SM_STAT_TYPE = {
  CORNERS: 34,
  SHOTS_TOTAL: 42,
  SHOTS_ON_TARGET: 86,
  OFFSIDES: 51,
  FOULS: 56,
  YELLOWCARDS: 84,
  REDCARDS: 83,
  YELLOWRED_CARDS: 85,
  BALL_POSSESSION: 45,
  SAVES: 57,
} as const;

/** SportMonks event type ids. */
export const SM_EVENT_TYPE = {
  VAR: 10,
  GOAL: 14,
  OWN_GOAL: 15,
  PENALTY_GOAL: 16,
  MISSED_PENALTY: 17,
  SUBSTITUTION: 18,
  YELLOWCARD: 19,
  REDCARD: 20,
  YELLOWRED_CARD: 21,
  VAR_CARD: 1697,
} as const;
