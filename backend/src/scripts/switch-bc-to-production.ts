/**
 * Switch all BetConstruct providers from STAGE to PRODUCTION credentials, in
 * one atomic update per provider: set the production OperatorId (partner_id)
 * AND re-seal the production Shared Key, preserving the RAuth key.
 *
 * Production RGS calls our wallet with its OperatorId in the body; we resolve
 * the provider by config.partner_id, so that id MUST be the production one or
 * every call fails with "Unknown operator". The launch URL and the
 * Authentication response also echo config.partner_id, so both move together.
 *
 *   BC_PROD_SHARED_KEY='...' npx tsx src/scripts/switch-bc-to-production.ts
 *
 * Env:
 *   BC_PROD_SHARED_KEY   (required) production Shared Key
 *   BC_PROD_PARTNER_ID   production OperatorId / PartnerId   (default 18779560)
 *   BC_FROM_PARTNER_ID   only switch providers currently on this id (default 18779559)
 *
 * Idempotent: re-running finds nothing once providers are on the production id.
 * To switch back to stage, run again with the stage values swapped.
 */
import { withTenantClient } from '../infrastructure/db/tenant-client';
import {
  openBcSecrets,
  sealBcSecrets,
  type BcProviderConfig,
} from '../modules/games/betconstruct/betconstruct.config';

const PROD_KEY = (process.env.BC_PROD_SHARED_KEY ?? '').trim();
const PROD_ID = Number(process.env.BC_PROD_PARTNER_ID ?? '18779560');
const FROM_ID = String(process.env.BC_FROM_PARTNER_ID ?? '18779559').trim();

async function main(): Promise<void> {
  if (!PROD_KEY) throw new Error('BC_PROD_SHARED_KEY env is required (the production Shared Key).');
  if (!Number.isFinite(PROD_ID)) throw new Error('BC_PROD_PARTNER_ID must be a number.');

  const n = await withTenantClient({ tenantId: null, bypassRls: true }, async (client) => {
    const rows = await client.query<{
      id: string;
      slug: string;
      config: BcProviderConfig;
      encrypted_secret: string | null;
    }>(
      `SELECT id, slug, config, encrypted_secret
         FROM external_game_providers
        WHERE config->>'kind' = 'betconstruct'
          AND config->>'partner_id' = $1`,
      [FROM_ID]
    );
    if (rows.rows.length === 0) {
      console.log(`No betconstruct providers on partner_id ${FROM_ID} — nothing to switch.`);
      return 0;
    }
    let count = 0;
    for (const r of rows.rows) {
      const newConfig = { ...r.config, partner_id: PROD_ID };
      const cur = openBcSecrets(r.encrypted_secret);
      const sealed = sealBcSecrets({ shared_key: PROD_KEY, rauth_private_key: cur.rauth_private_key });
      await client.query(
        `UPDATE external_game_providers
            SET config = $2::jsonb, encrypted_secret = $3, updated_at = now()
          WHERE id = $1`,
        [r.id, JSON.stringify(newConfig), sealed]
      );
      console.log(`  ${r.slug}: partner_id ${FROM_ID} -> ${PROD_ID}, Shared Key re-sealed${cur.rauth_private_key ? ' (RAuth preserved)' : ''}`);
      count++;
    }
    return count;
  });

  if (n > 0) {
    console.log(`\n✅ Switched ${n} provider(s) to PRODUCTION (OperatorId ${PROD_ID}).`);
    console.log('Stage (OperatorId ' + FROM_ID + ') will no longer be accepted.');
    console.log('Confirm with a live production Authentication; if it returns ErrorId 130, re-check the key.');
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('switch-bc-to-production failed:', err);
    process.exit(1);
  });
