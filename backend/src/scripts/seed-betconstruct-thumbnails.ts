/**
 * Enrich the already-registered Pascal Games (BetConstruct) catalogue with real
 * thumbnails (and optionally official names) from the Get Games dump.
 *
 * SAFE BY DESIGN: it only UPDATEs rows that already exist in
 * external_game_provider_games for the pascal-games provider. It never inserts
 * new games and never flips `enabled`, so the curated game list stays exactly
 * as seeded — only thumbnail_url (and name, if asked) are filled in.
 *
 *   BC_CMS_URL=https://<cms-host> npx tsx src/scripts/seed-betconstruct-thumbnails.ts
 *
 * Env:
 *   BC_CMS_URL          (required) the operator's CMS / games-dump host, from the PM
 *   BC_UPDATE_NAMES=true  also overwrite each game name with the dump's official name
 *   BC_GAMES_TENANT     tenant UUID (default: platform default tenant)
 *   BC_GAMES_ALL_TENANTS=true  enrich every tenant that has the provider
 */
import { withTenantClient } from '../infrastructure/db/tenant-client';
import { openBcSecrets, type BcProviderConfig } from '../modules/games/betconstruct/betconstruct.config';
import { fetchGamesDump, type BcGameModel } from '../modules/games/betconstruct/betconstruct.catalogue';

const DEFAULT_TENANT = '1c7764a5-a7cf-41af-a570-3562d51442ad';

/** Resolve the dump game's icon to an absolute URL (relative paths hang off the CMS host). */
function iconUrl(cms: string, g: BcGameModel): string | null {
  const icon = g.webpSrc?.icon ?? g.src?.icon ?? null;
  if (!icon) return null;
  if (/^https?:\/\//i.test(icon)) return icon;
  const base = cms.replace(/\/+$/, '');
  return `${base}${icon.startsWith('/') ? '' : '/'}${icon}`;
}

async function main() {
  // Host override; otherwise each provider's stored config.cms_url (set to the
  // CNAMEd custom hostname, e.g. https://cms.1birr.bet) is used.
  const cmsOverride = (process.env.BC_CMS_URL ?? '').trim();
  const updateNames = process.env.BC_UPDATE_NAMES === 'true';

  await withTenantClient({ tenantId: null, bypassRls: true }, async (client) => {
    // Every BetConstruct studio provider (pascal-games, kiss-gaming, popok-gaming,
    // creedroomz) — they share the Get Games dump, so one fetch enriches all.
    const providerQ = await client.query<{ id: string; tenant_id: string; config: BcProviderConfig; encrypted_secret: string }>(
      // Default = every tenant that has a BetConstruct provider (production is
      // single-tenant, so no UUID needed). BC_GAMES_TENANT narrows to one.
      !(process.env.BC_GAMES_TENANT ?? '').trim()
        ? `SELECT id, tenant_id, config, encrypted_secret FROM external_game_providers WHERE config->>'kind' = 'betconstruct'`
        : `SELECT id, tenant_id, config, encrypted_secret FROM external_game_providers WHERE config->>'kind' = 'betconstruct' AND tenant_id = $1`,
      !(process.env.BC_GAMES_TENANT ?? '').trim() ? [] : [(process.env.BC_GAMES_TENANT as string).trim()]
    );
    if (providerQ.rows.length === 0) throw new Error('No BetConstruct providers found.');

    for (const provider of providerQ.rows) {
      const cms = (cmsOverride || provider.config.cms_url || '').trim();
      if (!cms) {
        throw new Error(
          `No CMS host for provider ${provider.id}: set BC_CMS_URL or the provider's config.cms_url (the CNAMEd host, e.g. https://cms.1birr.bet).`
        );
      }
      const raUser = provider.config.ra_user;
      const privateKey = openBcSecrets(provider.encrypted_secret).rauth_private_key;
      if (!raUser || !privateKey) throw new Error('ra_user / rauth_private_key not configured on provider.');

      const dump = await fetchGamesDump({ ...provider.config, cms_url: cms }, raUser, privateKey, { timeoutMs: 20000 });
      const byId = new Map<string, BcGameModel>();
      for (const g of dump) byId.set(String(g.id), g);
      console.log(`tenant ${provider.tenant_id}: dump returned ${dump.length} games`);

      const ours = await client.query<{ game_id: string }>(
        `SELECT game_id FROM external_game_provider_games WHERE provider_id = $1`,
        [provider.id]
      );
      let withThumb = 0;
      let notInDump = 0;
      const missing: string[] = [];
      for (const row of ours.rows) {
        const g = byId.get(row.game_id);
        if (!g) {
          notInDump += 1;
          missing.push(row.game_id);
          continue;
        }
        const url = iconUrl(cms, g);
        if (updateNames) {
          await client.query(
            `UPDATE external_game_provider_games SET thumbnail_url = $2, name = $3 WHERE provider_id = $1 AND game_id = $4`,
            [provider.id, url, g.name, row.game_id]
          );
        } else {
          await client.query(
            `UPDATE external_game_provider_games SET thumbnail_url = $2 WHERE provider_id = $1 AND game_id = $3`,
            [provider.id, url, row.game_id]
          );
        }
        if (url) withThumb += 1;
      }
      console.log(
        `  updated ${ours.rows.length} rows; ${withThumb} now have a thumbnail; ${notInDump} not present in dump` +
          (missing.length ? ` -> ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? ' …' : ''}` : '')
      );
    }
  });
  process.exit(0);
}

main().catch((err) => {
  console.error('seed-betconstruct-thumbnails failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
