/**
 * One-command SportMonks ingest: pull fixtures (next ~10 days) + their odds for
 * a tenant, so the trial board has data. The token must already be saved
 * (run seed-sportmonks-trial.ts first).
 *
 *   npx tsx src/scripts/ingest-sportmonks.ts
 *
 * Env:
 *   SM_TENANT     tenant UUID (default: auto-detect — the default tenant, else
 *                 the only tenant, else error asking for SM_TENANT)
 *   SM_FROM_DAYS  fixtures window start (default -1)
 *   SM_TO_DAYS    fixtures window end   (default 10)
 *   SM_ODDS_LIMIT odds rows to pull     (default 300)
 */
import { withTenantClient } from '../infrastructure/db/tenant-client';
import {
  ingestSportmonksPreview,
  ingestSportmonksOdds,
  relabelSportmonksLeagues,
} from '../modules/sports/sportmonks/sportmonks.ingest';

const DEFAULT_TENANT = '1c7764a5-a7cf-41af-a570-3562d51442ad';

async function resolveTenant(): Promise<string> {
  const env = (process.env.SM_TENANT ?? '').trim();
  if (env) return env;
  return withTenantClient({ tenantId: null, bypassRls: true }, async (c) => {
    const r = await c.query<{ id: string }>(`SELECT id FROM tenants`);
    if (r.rows.length === 0) throw new Error('No tenants exist in this database.');
    const def = r.rows.find((x) => x.id === DEFAULT_TENANT);
    if (def) return def.id;
    if (r.rows.length === 1) return r.rows[0].id;
    throw new Error(`Multiple tenants found; set SM_TENANT to one of: ${r.rows.map((x) => x.id).join(', ')}`);
  });
}

async function main() {
  const tenantId = await resolveTenant();
  const fromDays = Number(process.env.SM_FROM_DAYS ?? -1);
  const toDays = Number(process.env.SM_TO_DAYS ?? 10);
  const oddsLimit = Number(process.env.SM_ODDS_LIMIT ?? 300);
  console.log(`SportMonks ingest for tenant ${tenantId} (fixtures ${fromDays}..${toDays}d, odds limit ${oddsLimit})`);

  const fx = await ingestSportmonksPreview(tenantId, { fromDays, toDays, perDay: 100 });
  console.log('fixtures:', JSON.stringify(fx));

  const odds = await ingestSportmonksOdds(tenantId, { limit: oddsLimit });
  console.log('odds:', JSON.stringify(odds));

  try {
    const rl = await relabelSportmonksLeagues(tenantId);
    console.log('league labels:', JSON.stringify(rl));
  } catch (e) {
    console.log('league relabel skipped:', e instanceof Error ? e.message : e);
  }

  console.log('Done.');
  process.exit(0);
}

main().catch((err) => {
  console.error('ingest-sportmonks failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
