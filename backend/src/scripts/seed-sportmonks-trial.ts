/**
 * One-off: store the SportMonks TRIAL token (sealed) for a tenant.
 *
 * The token is read from the SM_TOKEN env var — NEVER hardcoded here — so it
 * stays out of source control. Run INSIDE the backend container so it seals
 * with the same ENCRYPTION_KEY the running backend uses:
 *
 *   docker compose exec -e SM_TOKEN=xxxxx backend \
 *     npx tsx src/scripts/seed-sportmonks-trial.ts
 *
 * Optional: SM_TENANT (tenant UUID, defaults to the platform default tenant),
 *           SM_BASE (base URL, defaults to the Football v3 base),
 *           SM_BOARD_ONLY=true  make the public board show ONLY SportMonks fixtures.
 */

import { withTenantClient } from '../infrastructure/db/tenant-client';
import {
  saveSportmonksConfig,
  presentSportmonksConfig,
  SPORTMONKS_DEFAULT_BASE_URL,
} from '../modules/sports/sportmonks/sportmonks.config';

async function main() {
  const token = (process.env.SM_TOKEN ?? '').trim();
  const tenantId = (process.env.SM_TENANT ?? '1c7764a5-a7cf-41af-a570-3562d51442ad').trim();
  const baseUrl = (process.env.SM_BASE ?? SPORTMONKS_DEFAULT_BASE_URL).trim();
  if (!token) {
    console.error('SM_TOKEN env var is required (the SportMonks api_token).');
    process.exit(1);
  }

  const boardOnly = process.env.SM_BOARD_ONLY === 'true' ? true : undefined;
  await withTenantClient({ tenantId, bypassRls: true }, async (client) => {
    await saveSportmonksConfig(client, tenantId, { enabled: true, baseUrl, apiToken: token, boardOnly });
    const masked = await presentSportmonksConfig(client, tenantId);
    console.log('SportMonks trial config saved for tenant', tenantId);
    console.log(JSON.stringify(masked, null, 2));
  });
  process.exit(0);
}

main().catch((err) => {
  console.error('seed-sportmonks-trial failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
