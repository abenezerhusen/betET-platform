/**
 * SportMonks TRIAL admin routes — /api/admin/sportmonks-trial/*
 *
 * An ISOLATED evaluation surface for the SportMonks Football API trial. It is
 * mounted under the admin router (so it inherits admin auth + role gating) and:
 *   - stores/reads the sealed trial token (never echoed),
 *   - tests connectivity + shows the plan the token unlocks,
 *   - lists leagues (coverage), fixtures by date, and one fixture's full data,
 *   - runs the SETTLEMENT DRY-RUN proving our existing grader settles each
 *     market from SportMonks data.
 *
 * It performs NO writes to sports_events / sportsbook_bets / wallets and is
 * never called by a background worker — so the live odds_api integration and
 * all existing functionality are completely unaffected.
 *
 *   GET  /config
 *   PUT  /config                 { enabled?, base_url?, api_token? }
 *   GET  /test
 *   GET  /leagues?search=
 *   GET  /fixtures?date=YYYY-MM-DD&league_ids=2,5
 *   GET  /fixtures/:id
 *   GET  /settlement-preview/:id
 */

import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { withTenantClient } from '../../../infrastructure/db/tenant-client';
import { BadRequestError, NotFoundError } from '../../../http/errors/http-error';
import { getAdminScope, requireScopedTenantId } from '../../admin/admin-shared';
import {
  presentSportmonksConfig,
  resolveSportmonksConfig,
  saveSportmonksConfig,
} from './sportmonks.config';
import { SportmonksClient } from './sportmonks.client';
import { toNormalizedEvent } from './sportmonks.mapper';
import { buildSettlementPreview } from './sportmonks.settlement-preview';
import { runSettlementBacktest } from './sportmonks.backtest';
import {
  ingestSportmonksPreview,
  ingestSportmonksOdds,
  relabelSportmonksLeagues,
  purgeSportmonksEvents,
} from './sportmonks.ingest';
import { settleSportmonksResults } from './sportmonks.results';

const router = Router();

const wrap =
  <T>(fn: (req: Request) => Promise<T>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      next(err);
    }
  };

/** Resolve the trial config and build a client, or throw a clear 400. */
async function clientFor(tenantId: string): Promise<SportmonksClient> {
  const cfg = await withTenantClient({ tenantId }, (c) => resolveSportmonksConfig(c, tenantId));
  if (!cfg.apiToken) {
    throw new BadRequestError(
      'SportMonks trial token not configured. PUT /config with api_token first.',
      { reason: 'no_token' }
    );
  }
  return new SportmonksClient({ baseUrl: cfg.baseUrl, apiToken: cfg.apiToken });
}

/* ---- Config ------------------------------------------------------------- */

router.get(
  '/config',
  wrap(async (req) => {
    const tenantId = requireScopedTenantId(getAdminScope(req));
    return withTenantClient({ tenantId }, (c) => presentSportmonksConfig(c, tenantId));
  })
);

router.put(
  '/config',
  wrap(async (req) => {
    const tenantId = requireScopedTenantId(getAdminScope(req));
    const body = z
      .object({
        enabled: z.boolean().optional(),
        base_url: z.string().trim().url().optional(),
        api_token: z.string().trim().min(10).max(400).optional(),
      })
      .parse(req.body);
    await withTenantClient({ tenantId }, (c) =>
      saveSportmonksConfig(c, tenantId, {
        enabled: body.enabled,
        baseUrl: body.base_url,
        apiToken: body.api_token,
      })
    );
    return withTenantClient({ tenantId }, (c) => presentSportmonksConfig(c, tenantId));
  })
);

/* ---- Connectivity + coverage -------------------------------------------- */

router.get(
  '/test',
  wrap(async (req) => {
    const tenantId = requireScopedTenantId(getAdminScope(req));
    const client = await clientFor(tenantId);
    return client.testConnection();
  })
);

router.get(
  '/leagues',
  wrap(async (req) => {
    const tenantId = requireScopedTenantId(getAdminScope(req));
    const q = z
      .object({ search: z.string().trim().min(2).max(100).optional() })
      .parse(req.query);
    const client = await clientFor(tenantId);
    const leagues = await client.listLeagues({ search: q.search, perPage: 100 });
    return {
      count: leagues.length,
      leagues: leagues.map((l) => ({
        id: l.id,
        name: l.name,
        short_code: l.short_code ?? null,
        sub_type: l.sub_type ?? null,
        active: l.active ?? null,
        last_played_at: l.last_played_at ?? null,
      })),
    };
  })
);

/* ---- Fixtures ----------------------------------------------------------- */

router.get(
  '/fixtures',
  wrap(async (req) => {
    const tenantId = requireScopedTenantId(getAdminScope(req));
    const q = z
      .object({
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
        league_ids: z.string().trim().regex(/^[0-9,]+$/).optional(),
        per_page: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(req.query);
    const client = await clientFor(tenantId);
    const fixtures = await client.getFixturesByDate(q.date, {
      include: 'scores;participants;state;league',
      perPage: q.per_page,
      leagueIds: q.league_ids,
    });
    return {
      date: q.date,
      count: fixtures.length,
      fixtures: fixtures.map((f) => {
        const normalized = toNormalizedEvent(f);
        return {
          id: f.id,
          name: f.name ?? null,
          state: f.state?.developer_name ?? null,
          starts_at: f.starting_at ?? null,
          league: f.league?.name ?? null,
          result_info: f.result_info ?? null,
          normalized,
        };
      }),
    };
  })
);

router.get(
  '/fixtures/:id',
  wrap(async (req) => {
    const tenantId = requireScopedTenantId(getAdminScope(req));
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    const client = await clientFor(tenantId);
    const fixture = await client.getFixture(
      id,
      'scores;participants;state;league;events;statistics;periods'
    );
    if (!fixture) throw new NotFoundError('Fixture not found');
    const odds = await client.getPrematchOddsStatus(id);
    return {
      normalized: toNormalizedEvent(fixture),
      odds_feed: {
        available: odds.available,
        sample_count: odds.count,
        message: odds.message,
      },
      raw: {
        id: fixture.id,
        name: fixture.name ?? null,
        state: fixture.state ?? null,
        league: fixture.league ?? null,
        participants: (fixture.participants ?? []).map((p) => ({
          id: p.id,
          name: p.name,
          location: p.meta?.location ?? null,
        })),
        scores: fixture.scores ?? [],
        events_count: (fixture.events ?? []).length,
        statistics_count: (fixture.statistics ?? []).length,
      },
    };
  })
);

/* ---- Settlement dry-run ------------------------------------------------- */

router.get(
  '/settlement-preview/:id',
  wrap(async (req) => {
    const tenantId = requireScopedTenantId(getAdminScope(req));
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    const client = await clientFor(tenantId);
    const fixture = await client.getFixture(
      id,
      'scores;participants;state;league;statistics'
    );
    if (!fixture) throw new NotFoundError('Fixture not found');
    return buildSettlementPreview(fixture);
  })
);

/* ---- Results-only live preview: ingest / purge -------------------------- */

router.post(
  '/ingest',
  wrap(async (req) => {
    const tenantId = requireScopedTenantId(getAdminScope(req));
    const body = z
      .object({
        from_days: z.number().int().min(-7).max(0).default(-1),
        to_days: z.number().int().min(1).max(21).default(10),
        per_day: z.number().int().min(1).max(100).default(100),
      })
      .parse(req.body ?? {});
    // Ensure the token exists (clear error otherwise).
    await clientFor(tenantId);
    return ingestSportmonksPreview(tenantId, {
      fromDays: body.from_days,
      toDays: body.to_days,
      perDay: body.per_day,
    });
  })
);

router.post(
  '/ingest-odds',
  wrap(async (req) => {
    const tenantId = requireScopedTenantId(getAdminScope(req));
    const body = z.object({ limit: z.number().int().min(1).max(500).default(300) }).parse(req.body ?? {});
    await clientFor(tenantId);
    return ingestSportmonksOdds(tenantId, { limit: body.limit });
  })
);

router.post(
  '/relabel-leagues',
  wrap(async (req) => {
    const tenantId = requireScopedTenantId(getAdminScope(req));
    await clientFor(tenantId);
    return relabelSportmonksLeagues(tenantId);
  })
);

router.post(
  '/settle-results',
  wrap(async (req) => {
    const tenantId = requireScopedTenantId(getAdminScope(req));
    const body = z
      .object({
        // Allow 0 for immediate settlement when manually testing.
        delay_minutes: z.number().int().min(0).max(360).optional(),
        limit: z.number().int().min(1).max(200).default(60),
      })
      .parse(req.body ?? {});
    await clientFor(tenantId);
    return settleSportmonksResults(tenantId, {
      delayMinutes: body.delay_minutes,
      limit: body.limit,
    });
  })
);

router.post(
  '/board-mode',
  wrap(async (req) => {
    const tenantId = requireScopedTenantId(getAdminScope(req));
    const body = z.object({ board_only: z.boolean() }).parse(req.body ?? {});
    await withTenantClient({ tenantId }, (c) =>
      saveSportmonksConfig(c, tenantId, { boardOnly: body.board_only })
    );
    return withTenantClient({ tenantId }, (c) => presentSportmonksConfig(c, tenantId));
  })
);

router.post(
  '/purge',
  wrap(async (req) => {
    const tenantId = requireScopedTenantId(getAdminScope(req));
    const deleted = await purgeSportmonksEvents(tenantId);
    return { ok: true, deleted };
  })
);

/* ---- Settlement back-test (batch dry-run over a date range) ------------- */

router.get(
  '/settlement-backtest',
  wrap(async (req) => {
    const tenantId = requireScopedTenantId(getAdminScope(req));
    const q = z
      .object({
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        league_ids: z.string().trim().regex(/^[0-9,]+$/).optional(),
        max_fixtures: z.coerce.number().int().min(1).max(500).default(200),
      })
      .parse(req.query);
    const client = await clientFor(tenantId);
    return runSettlementBacktest(client, {
      from: q.from,
      to: q.to,
      leagueIds: q.league_ids,
      maxFixtures: q.max_fixtures,
    });
  })
);

export default router;
