/**
 * SportMonks results + GUARDED auto-settlement.
 *
 * SportMonks gives no "final" flag and may CORRECT a score after full-time, so
 * settling the instant a match first reads FT is unsafe. This poller therefore:
 *
 *   1. Observes SportMonks fixtures past kickoff. On the FIRST read of a
 *      finished state it stamps `sm_finished_at` but does NOT record the score
 *      or flip status yet.
 *   2. Only once `sm_finished_at` is older than CORRECTION_DELAY_MINUTES does it
 *      record the (latest, re-fetched) regulation score and flip the event to
 *      `finished` — at which point the EXISTING, provider-agnostic settlement
 *      engine (settleAlreadyFinishedEvents) credits the wallets.
 *
 * Cancelled → voided/refunded via the existing engine. Postponed → marked.
 * Never throws to the caller; bounded per run.
 */

import { logger } from '../../../infrastructure/logger';
import { withTenantClient } from '../../../infrastructure/db/tenant-client';
import {
  handleEventCancelled,
  handleEventPostponed,
} from '../../admin/settlement/settlement.service';
import { settleAlreadyFinishedEvents } from '../providers/results.service';
import { resolveSportmonksConfig } from './sportmonks.config';
import { SportmonksClient } from './sportmonks.client';
import { mapState, extractSettlementScores } from './sportmonks.mapper';

/** How long after first seeing FT we wait (for corrections) before settling. */
export const CORRECTION_DELAY_MINUTES = 10;

export interface SmResultsOutcome {
  observed: number;
  awaiting_confirmation: number; // seen finished, still inside the delay window
  finalized: number; // score recorded + flipped to finished this run
  settled: number; // tickets auto-settled
  cancelled: number;
}

export async function settleSportmonksResults(
  tenantId: string,
  opts: { delayMinutes?: number; limit?: number } = {}
): Promise<SmResultsOutcome> {
  const delayMinutes = opts.delayMinutes ?? CORRECTION_DELAY_MINUTES;
  const limit = opts.limit ?? 60;
  const zero: SmResultsOutcome = {
    observed: 0,
    awaiting_confirmation: 0,
    finalized: 0,
    settled: 0,
    cancelled: 0,
  };

  const cfg = await withTenantClient({ tenantId }, (c) => resolveSportmonksConfig(c, tenantId));
  if (!cfg.apiToken || !cfg.enabled) return zero;
  const client = new SportmonksClient({ baseUrl: cfg.baseUrl, apiToken: cfg.apiToken, timeoutMs: 30000 });

  // SportMonks fixtures past kickoff that we haven't finalized yet.
  const due = await withTenantClient({ tenantId, bypassRls: true }, (c) =>
    c.query<{ id: string; pid: string; finished_at: string | null }>(
      `SELECT id, metadata->>'provider_event_id' AS pid,
              metadata->>'sm_finished_at' AS finished_at
         FROM sports_events
        WHERE tenant_id = $1
          AND metadata->>'provider' = 'sportmonks'
          AND status IN ('scheduled', 'live')
          AND starts_at < now()
        ORDER BY starts_at ASC
        LIMIT $2`,
      [tenantId, limit]
    )
  );
  if (due.rows.length === 0) return zero;

  let observed = 0;
  let awaiting = 0;
  let finalized = 0;
  let cancelled = 0;
  const cancelledIds: string[] = [];
  const postponedIds: string[] = [];

  for (const row of due.rows) {
    if (!row.pid) continue;
    observed += 1;
    let fixture;
    try {
      fixture = await client.getFixture(row.pid, 'state;scores;participants');
    } catch (err) {
      logger.warn({ err, pid: row.pid }, 'sportmonks-results: fetch failed');
      continue;
    }
    if (!fixture) continue;

    const state = mapState(fixture);

    if (state === 'finished') {
      const sc = extractSettlementScores(fixture);
      if (sc.settlement.home === null || sc.settlement.away === null) continue;

      if (!row.finished_at) {
        // First observation of FT — stamp the timestamp, wait for corrections.
        await withTenantClient({ tenantId, bypassRls: true }, (c) =>
          c.query(
            `UPDATE sports_events
                SET metadata = COALESCE(metadata, '{}'::jsonb)
                      || jsonb_build_object('sm_finished_at', now()),
                    updated_at = now()
              WHERE id = $1`,
            [row.id]
          )
        );
        awaiting += 1;
        continue;
      }

      const ageMs = Date.now() - new Date(row.finished_at).getTime();
      if (ageMs < delayMinutes * 60 * 1000) {
        awaiting += 1;
        continue; // still inside the correction window
      }

      // Delay elapsed — record the latest regulation score and flip to finished.
      await withTenantClient({ tenantId, bypassRls: true }, (c) =>
        c.query(
          `UPDATE sports_events
              SET home_score = $2, away_score = $3,
                  status = 'finished', updated_at = now()
            WHERE id = $1 AND status <> 'finished'`,
          [row.id, sc.settlement.home, sc.settlement.away]
        )
      );
      finalized += 1;
    } else if (state === 'cancelled') {
      cancelledIds.push(row.id);
    } else if (state === 'postponed') {
      postponedIds.push(row.id);
    }
  }

  // Void + refund cancelled events via the existing engine.
  for (const id of cancelledIds) {
    try {
      await handleEventCancelled({ tenantId, eventId: id, actorId: null });
      cancelled += 1;
    } catch (err) {
      logger.warn({ err, tenantId, eventId: id }, 'sportmonks-results: cancel failed');
    }
  }
  for (const id of postponedIds) {
    try {
      await handleEventPostponed({ tenantId, eventId: id, waitHours: 72, actorId: null });
    } catch (err) {
      logger.warn({ err, tenantId, eventId: id }, 'sportmonks-results: postpone failed');
    }
  }

  // Settle every event now finished-with-score that still has pending bets,
  // through the EXISTING wallet-crediting engine (provider-agnostic, idempotent).
  const settledOut = await settleAlreadyFinishedEvents(tenantId);

  return {
    observed,
    awaiting_confirmation: awaiting,
    finalized,
    settled: settledOut.settled,
    cancelled,
  };
}
