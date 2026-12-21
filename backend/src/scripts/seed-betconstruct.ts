/**
 * One-off: register Pascal Games (BetConstruct RGS) as an external game
 * provider for a tenant, with its secrets sealed. Reuses the generic
 * external_game_providers table so the games auto-surface in the user panel.
 *
 * Secrets are read from env (NEVER hardcoded) so they stay out of source
 * control, and are sealed with the SAME ENCRYPTION_KEY the running backend
 * uses — so run it inside the backend runtime, e.g.:
 *
 *   BC_SHARED_KEY=xxxx npx tsx src/scripts/seed-betconstruct.ts
 *
 * Env:
 *   BC_SHARED_KEY           (required) BetConstruct Shared Key
 *   BC_PARTNER_ID           OperatorId / PartnerId (default 18779559)
 *   BC_RGS_URL              Launch host base (default games.bcrgslaunchgame.com)
 *   BC_CMS_URL              Get Games host            (optional, from PM)
 *   BC_RA_USER              RAuth public user UUID    (optional, from PM)
 *   BC_RAUTH_PRIVATE_KEY    RAuth private key         (optional, from PM)
 *   BC_CATALOGUE_FILTER     provider name/title substring to keep (optional)
 *   BC_TENANT               tenant UUID (default: platform default tenant)
 *   BC_ALL_TENANTS=true     register for every tenant instead of one
 *   BC_SYNC=true            also run the catalogue sync (needs CMS + RAuth)
 */
import { withTenantClient } from '../infrastructure/db/tenant-client';
import {
  BC_KIND,
  BC_DEFAULT_RGS_URL,
  sealBcSecrets,
  type BcSecrets,
} from '../modules/games/betconstruct/betconstruct.config';
import { resolveProviderByOperatorId, type BcProviderRow } from '../modules/games/betconstruct/betconstruct.service';
import { syncGames } from '../modules/games/betconstruct/betconstruct.catalogue';

const DEFAULT_TENANT = '1c7764a5-a7cf-41af-a570-3562d51442ad';

async function registerForTenant(
  client: import('pg').PoolClient,
  tenantId: string,
  partnerId: number,
  sealed: string,
  config: Record<string, unknown>
): Promise<string> {
  const q = await client.query<{ id: string }>(
    `INSERT INTO external_game_providers
       (tenant_id, name, slug, base_url, auth_method, encrypted_secret,
        sandbox, status, config)
     VALUES ($1, 'Pascal Games', 'pascal-games', $2, 'none', $3, false, 'Active', $4::jsonb)
     ON CONFLICT (tenant_id, slug)
     DO UPDATE SET base_url = EXCLUDED.base_url,
                   encrypted_secret = EXCLUDED.encrypted_secret,
                   status = 'Active',
                   config = EXCLUDED.config,
                   updated_at = now()
     RETURNING id`,
    [tenantId, String(config.rgs_url), sealed, JSON.stringify(config)]
  );
  return q.rows[0].id;
}

async function main() {
  const sharedKey = (process.env.BC_SHARED_KEY ?? '').trim();
  if (!sharedKey) {
    console.error('BC_SHARED_KEY env var is required.');
    process.exit(1);
  }
  const partnerId = Number((process.env.BC_PARTNER_ID ?? '18779559').trim());
  const rgsUrl = (process.env.BC_RGS_URL ?? BC_DEFAULT_RGS_URL).replace(/\/+$/, '');
  const cmsUrl = (process.env.BC_CMS_URL ?? '').trim() || undefined;
  const raUser = (process.env.BC_RA_USER ?? '').trim() || undefined;
  const rauthPrivateKey = (process.env.BC_RAUTH_PRIVATE_KEY ?? '').trim() || undefined;
  const catalogueFilter = (process.env.BC_CATALOGUE_FILTER ?? '').trim() || undefined;
  const runSync = process.env.BC_SYNC === 'true';

  const secrets: BcSecrets = { shared_key: sharedKey, rauth_private_key: rauthPrivateKey };
  const sealed = sealBcSecrets(secrets);
  const config: Record<string, unknown> = {
    kind: BC_KIND,
    partner_id: partnerId,
    rgs_url: rgsUrl,
    device_type: 1,
    ...(cmsUrl ? { cms_url: cmsUrl } : {}),
    ...(raUser ? { ra_user: raUser } : {}),
    ...(catalogueFilter ? { catalogue_filter: catalogueFilter } : {}),
  };

  await withTenantClient({ tenantId: null, bypassRls: true }, async (client) => {
    let tenantIds: string[];
    if (process.env.BC_ALL_TENANTS === 'true') {
      const t = await client.query<{ id: string }>(`SELECT id FROM tenants`);
      tenantIds = t.rows.map((r) => r.id);
    } else if ((process.env.BC_TENANT ?? '').trim()) {
      tenantIds = [(process.env.BC_TENANT as string).trim()];
    } else {
      // Auto-detect: the known default tenant if present, else the only tenant,
      // else ask for BC_TENANT. Avoids hardcoding a tenant id that may not exist
      // in this database (e.g. production has its own tenant UUID).
      const t = await client.query<{ id: string }>(`SELECT id FROM tenants`);
      if (t.rows.length === 0) {
        throw new Error('No tenants exist in this database — run the base seed first.');
      }
      const def = t.rows.find((r) => r.id === DEFAULT_TENANT);
      if (def) tenantIds = [def.id];
      else if (t.rows.length === 1) tenantIds = [t.rows[0].id];
      else throw new Error(`Multiple tenants found; set BC_TENANT to one of: ${t.rows.map((r) => r.id).join(', ')}`);
      console.log(`Auto-selected tenant ${tenantIds[0]} (set BC_TENANT to override).`);
    }
    for (const tenantId of tenantIds) {
      const id = await registerForTenant(client, tenantId, partnerId, sealed, config);
      console.log(`Pascal Games registered for tenant ${tenantId} (provider ${id})`);
    }

    if (runSync) {
      const provider: BcProviderRow | null = await resolveProviderByOperatorId(client, partnerId);
      if (!provider) {
        console.warn('Catalogue sync skipped: provider not resolvable by OperatorId');
      } else {
        const res = await syncGames(client, provider, { filter: catalogueFilter });
        console.log(`Catalogue sync: fetched ${res.fetched}, upserted ${res.upserted}`);
      }
    }
  });

  console.log('Done. partnerId=%s rgs=%s cms=%s rauth=%s', partnerId, rgsUrl, cmsUrl ?? '(pending)', raUser ? 'set' : '(pending)');
  process.exit(0);
}

main().catch((err) => {
  console.error('seed-betconstruct failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
