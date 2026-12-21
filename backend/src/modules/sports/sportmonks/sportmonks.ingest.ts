/**
 * SportMonks TRIAL ingest (results-only live preview).
 *
 * Writes REAL SportMonks fixtures into the EXISTING sports_events table so the
 * user panel shows real leagues + matches + scores. Rows are tagged
 * metadata.provider = 'sportmonks' (distinct from the live 'odds_api' feed) so
 * they are:
 *   - identifiable,
 *   - fully REVERSIBLE (purgeSportmonksEvents deletes exactly these rows),
 *   - ignored by the odds_api background sync (which keys off 'odds_api').
 *
 * NO odds/markets/selections are written (this subscription has no Odds
 * add-on), so these matches render unpriced ("—") and are not bettable — which
 * the user panel already handles gracefully. No wallet/settlement side effects.
 */

import { withTenantClient } from '../../../infrastructure/db/tenant-client';
import { logger } from '../../../infrastructure/logger';
import { SportmonksClient } from './sportmonks.client';
import { resolveSportmonksConfig } from './sportmonks.config';
import { toNormalizedEvent } from './sportmonks.mapper';
import { normalizeSportmonksOdds, type SmOddRow } from './sportmonks.odds-normalizer';
import { fetchLeagueNameMap, leagueIdFromSportKey, type LeagueNameMap } from './sportmonks.leagues';
import { upsertMarkets } from '../providers/provider.repository';
import type { NormalizedEvent } from '../providers/odds-api.types';

export interface IngestResult {
  dates: number;
  fixtures_seen: number;
  events_written: number;
  skipped_no_teams: number;
}

/** Insert/refresh a batch of SportMonks events (tagged provider='sportmonks'). */
async function writeEvents(tenantId: string, events: NormalizedEvent[]): Promise<number> {
  if (events.length === 0) return 0;
  const payload = events.map((ev) => ({
    provider_event_id: ev.providerEventId,
    provider_sport_key: ev.providerSportKey,
    sport: ev.sport,
    league: ev.league,
    home_team: ev.homeTeam,
    away_team: ev.awayTeam,
    starts_at: ev.startsAt,
    status: ev.status,
    home_score: ev.homeScore,
    away_score: ev.awayScore,
  }));
  return withTenantClient({ tenantId, bypassRls: true }, async (client) => {
    const res = await client.query(
      `INSERT INTO sports_events
          (tenant_id, sport, league, home_team, away_team, starts_at, status,
           home_score, away_score, stats, metadata)
       SELECT $1, x.sport, x.league, x.home_team, x.away_team, x.starts_at, x.status,
              x.home_score, x.away_score, '{}'::jsonb,
              jsonb_strip_nulls(jsonb_build_object(
                'provider', 'sportmonks',
                'provider_event_id', x.provider_event_id,
                'provider_sport_key', x.provider_sport_key))
         FROM jsonb_to_recordset($2::jsonb) AS x(
                provider_event_id text, provider_sport_key text, sport text,
                league text, home_team text, away_team text, starts_at timestamptz,
                status text, home_score int, away_score int)
       ON CONFLICT (tenant_id, (metadata->>'provider_event_id'))
          WHERE metadata ? 'provider_event_id'
       DO UPDATE SET
          starts_at  = EXCLUDED.starts_at,
          status     = EXCLUDED.status,
          home_score = COALESCE(EXCLUDED.home_score, sports_events.home_score),
          away_score = COALESCE(EXCLUDED.away_score, sports_events.away_score),
          league     = COALESCE(EXCLUDED.league, sports_events.league),
          metadata   = COALESCE(sports_events.metadata, '{}'::jsonb) || EXCLUDED.metadata,
          updated_at = now()`,
      [tenantId, JSON.stringify(payload)]
    );
    return res.rowCount ?? 0;
  });
}

function* eachDate(fromDays: number, toDays: number): Generator<string> {
  const base = Date.now();
  for (let d = fromDays; d <= toDays; d += 1) {
    yield new Date(base + d * 86400000).toISOString().slice(0, 10);
  }
}

/**
 * Pull SportMonks fixtures across a day window and upsert them as preview
 * events. Default window: yesterday → +10 days (recent results + upcoming).
 */
export async function ingestSportmonksPreview(
  tenantId: string,
  opts: { fromDays?: number; toDays?: number; perDay?: number } = {}
): Promise<IngestResult> {
  const cfg = await withTenantClient({ tenantId }, (c) => resolveSportmonksConfig(c, tenantId));
  if (!cfg.apiToken) throw new Error('SportMonks token not configured');
  const client = new SportmonksClient({ baseUrl: cfg.baseUrl, apiToken: cfg.apiToken, timeoutMs: 30000 });

  const fromDays = opts.fromDays ?? -1;
  const toDays = opts.toDays ?? 10;
  const perDay = opts.perDay ?? 100;

  // Canonical "Country - League" names so fixtures align with the Top-League
  // shortcuts (best-effort; falls back to the bare league name).
  let leagueMap: LeagueNameMap = new Map();
  try {
    leagueMap = await fetchLeagueNameMap(client);
  } catch (err) {
    logger.warn({ err }, 'sportmonks-ingest: league-name map fetch failed');
  }

  let fixturesSeen = 0;
  let eventsWritten = 0;
  let skipped = 0;
  let dateCount = 0;

  for (const date of eachDate(fromDays, toDays)) {
    dateCount += 1;
    let fixtures;
    try {
      fixtures = await client.getFixturesByDate(date, {
        include: 'participants;state;league;scores',
        perPage: perDay,
        allPages: true, // walk every page so dense days aren't truncated
      });
    } catch (err) {
      logger.warn({ err, date }, 'sportmonks-ingest: date fetch failed');
      continue;
    }
    fixturesSeen += fixtures.length;
    const normalized: NormalizedEvent[] = [];
    for (const f of fixtures) {
      const canonical = f.league_id != null ? leagueMap.get(f.league_id) : null;
      const ev = toNormalizedEvent(f, canonical ?? null);
      if (ev) normalized.push(ev);
      else skipped += 1;
    }
    eventsWritten += await writeEvents(tenantId, normalized);
  }

  return { dates: dateCount, fixtures_seen: fixturesSeen, events_written: eventsWritten, skipped_no_teams: skipped };
}

export interface OddsIngestResult {
  events_considered: number;
  events_priced: number;
  markets_written: number;
  no_odds: number;
  rate_limited: boolean;
}

/**
 * Fetch pre-match odds for the SportMonks preview fixtures and write real
 * markets/selections onto them (so they become priced + bettable). One odds
 * request per fixture; SportMonks' hourly entity budget (3000 on Pro) covers a
 * few hundred easily. Scoped to upcoming/scheduled sportmonks-tagged events.
 */
export async function ingestSportmonksOdds(
  tenantId: string,
  opts: { limit?: number } = {}
): Promise<OddsIngestResult> {
  const cfg = await withTenantClient({ tenantId }, (c) => resolveSportmonksConfig(c, tenantId));
  if (!cfg.apiToken) throw new Error('SportMonks token not configured');
  const client = new SportmonksClient({ baseUrl: cfg.baseUrl, apiToken: cfg.apiToken, timeoutMs: 30000 });

  const due = await withTenantClient({ tenantId, bypassRls: true }, (c) =>
    c.query<{ id: string; pid: string; home_team: string; away_team: string }>(
      `SELECT id, metadata->>'provider_event_id' AS pid, home_team, away_team
         FROM sports_events
        WHERE tenant_id = $1
          AND metadata->>'provider' = 'sportmonks'
          AND status IN ('scheduled', 'live')
          AND starts_at > now() - interval '3 hours'
        ORDER BY starts_at ASC
        LIMIT $2`,
      [tenantId, opts.limit ?? 300]
    )
  );

  let priced = 0;
  let marketsWritten = 0;
  let noOdds = 0;
  let rateLimited = false;
  for (const ev of due.rows) {
    if (!ev.pid) continue;
    let rows: unknown[];
    try {
      rows = await client.getPrematchOdds(ev.pid);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Hourly entity budget hit — stop cleanly; the pass is idempotent and
      // resumes on the next run.
      if (/429|rate.?limit/i.test(msg)) {
        rateLimited = true;
        break;
      }
      logger.warn({ err, pid: ev.pid }, 'sportmonks-odds: fetch failed');
      continue;
    }
    if (rows.length === 0) {
      noOdds += 1;
      continue;
    }
    const markets = normalizeSportmonksOdds(rows as SmOddRow[], ev.home_team, ev.away_team);
    if (markets.length === 0) {
      noOdds += 1;
      continue;
    }
    const n = await withTenantClient({ tenantId, bypassRls: true }, (c) =>
      upsertMarkets(c, tenantId, ev.id, markets)
    );
    marketsWritten += n;
    if (n > 0) priced += 1;
  }

  return {
    events_considered: due.rows.length,
    events_priced: priced,
    markets_written: marketsWritten,
    no_odds: noOdds,
    rate_limited: rateLimited,
  };
}

/**
 * Relabel existing SportMonks events to canonical "Country - League" names
 * (e.g. bare "Premier League" → "England - Premier League"). Idempotent.
 */
export async function relabelSportmonksLeagues(tenantId: string): Promise<{ updated: number }> {
  const cfg = await withTenantClient({ tenantId }, (c) => resolveSportmonksConfig(c, tenantId));
  if (!cfg.apiToken) throw new Error('SportMonks token not configured');
  const client = new SportmonksClient({ baseUrl: cfg.baseUrl, apiToken: cfg.apiToken, timeoutMs: 30000 });
  const leagueMap = await fetchLeagueNameMap(client);

  return withTenantClient({ tenantId, bypassRls: true }, async (c) => {
    const rows = await c.query<{ id: string; sport_key: string | null; league: string | null }>(
      `SELECT id, metadata->>'provider_sport_key' AS sport_key, league
         FROM sports_events
        WHERE tenant_id = $1 AND metadata->>'provider' = 'sportmonks'`,
      [tenantId]
    );
    let updated = 0;
    for (const r of rows.rows) {
      const lid = leagueIdFromSportKey(r.sport_key);
      const name = lid != null ? leagueMap.get(lid) : null;
      if (name && name !== r.league) {
        await c.query(`UPDATE sports_events SET league = $2, updated_at = now() WHERE id = $1`, [r.id, name]);
        updated += 1;
      }
    }
    return { updated };
  });
}

/** Reverse the preview: delete every sportmonks-tagged event for the tenant. */
export async function purgeSportmonksEvents(tenantId: string): Promise<number> {
  return withTenantClient({ tenantId, bypassRls: true }, async (client) => {
    // Remove dependent markets/selections first (none are written today, but be
    // safe if a future run added them), then the events.
    await client.query(
      `DELETE FROM sports_selections s
        USING sports_markets m, sports_events e
        WHERE s.market_id = m.id AND m.event_id = e.id
          AND e.tenant_id = $1 AND e.metadata->>'provider' = 'sportmonks'`,
      [tenantId]
    );
    await client.query(
      `DELETE FROM sports_markets m
        USING sports_events e
        WHERE m.event_id = e.id
          AND e.tenant_id = $1 AND e.metadata->>'provider' = 'sportmonks'`,
      [tenantId]
    );
    const r = await client.query(
      `DELETE FROM sports_events
        WHERE tenant_id = $1 AND metadata->>'provider' = 'sportmonks'`,
      [tenantId]
    );
    return r.rowCount ?? 0;
  });
}
