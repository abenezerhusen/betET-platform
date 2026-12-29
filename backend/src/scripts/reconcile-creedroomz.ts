/**
 * Reconcile our CreedRoomz catalogue to match BetConstruct's live getGames list
 * (the source of truth for what's actually launchable for our partner).
 *
 * Our CreedRoomz games were originally seeded from an operator PDF (153 titles),
 * but BetConstruct's CMS only serves 122 of them for partner 18779560 — and it
 * serves 41 CreedRoomz games we never seeded. This script makes our catalogue
 * EXACTLY match the CMS:
 *   - ADD    CreedRoomz games present in the CMS but missing from our DB
 *            (enabled, with name + icon_3 thumbnail).
 *   - REMOVE our CreedRoomz games NOT present in the CMS (phantom entries that
 *            have no thumbnail and would fail to launch).
 *   - UPDATE name + thumbnail on games present in both.
 *
 * SAFETY: scoped strictly to the `creedroomz` provider row(s) — slots
 * (Pascal/Kiss/POPOK/KVG) are never touched. DRY-RUN by default: it prints the
 * exact add/remove lists and writes NOTHING unless BC_RECONCILE_APPLY=true.
 *
 *   # preview (no writes):
 *   npx tsx src/scripts/reconcile-creedroomz.ts
 *   # apply:
 *   BC_RECONCILE_APPLY=true npx tsx src/scripts/reconcile-creedroomz.ts
 *
 * Env (optional):
 *   BC_THUMB_HOST        getGames host (default https://go-cms.1birr.bet)
 *   BC_THUMB_PARTNER_ID  partner_id (default 18779560)
 *   BC_CREED_PROVIDERS   CreedRoomz provider codes (default VIVC,VGS)
 *   BC_GAMES_TENANT      limit to one tenant (default: all tenants with creedroomz)
 */
import { execFileSync } from 'node:child_process';
import { withTenantClient } from '../infrastructure/db/tenant-client';

const HOST = (process.env.BC_THUMB_HOST ?? 'https://go-cms.1birr.bet').trim().replace(/\/+$/, '');
const PARTNER = (process.env.BC_THUMB_PARTNER_ID ?? '18779560').trim();
const CREED_PROVIDERS = (process.env.BC_CREED_PROVIDERS ?? 'VIVC,VGS')
  .split(',').map((s) => s.trim()).filter(Boolean);
const APPLY = process.env.BC_RECONCILE_APPLY === 'true';
const TENANT = (process.env.BC_GAMES_TENANT ?? '').trim();
const BASE = `${HOST}/casino/getGames?partner_id=${PARTNER}`;

interface ApiGame {
  extearnal_game_id?: string | number;
  name?: string;
  icon_3?: string;
  categories?: (string | number)[];
}

function curlJson(url: string): { games?: ApiGame[]; total_count?: number } {
  try {
    const out = execFileSync('curl', ['-s', '--max-time', '30', url], { maxBuffer: 1e8 }).toString();
    return JSON.parse(out);
  } catch {
    return { games: [] };
  }
}

/** Fetch the full CreedRoomz catalogue, unioning provider + provider×category
 *  slices to break the endpoint's 100-row cap. */
function fetchCreedGames(): Map<string, ApiGame> {
  const games = new Map<string, ApiGame>();
  const cats = new Set<string>();
  const add = (gs?: ApiGame[]): void => {
    for (const g of gs ?? []) {
      const id = String(g.extearnal_game_id ?? '');
      if (id && id !== 'undefined' && !games.has(id)) games.set(id, g);
      for (const c of g.categories ?? []) cats.add(String(c));
    }
  };
  for (const p of CREED_PROVIDERS) add(curlJson(`${BASE}&provider=${p}`).games);
  // Second pass: provider × category to pull any games beyond the first 100.
  for (const p of CREED_PROVIDERS) for (const c of cats) add(curlJson(`${BASE}&provider=${p}&category=${c}`).games);
  return games;
}

async function main(): Promise<void> {
  const cms = fetchCreedGames();
  const withIcon = [...cms.values()].filter((g) => g.icon_3).length;
  console.log(
    `CMS CreedRoomz: fetched ${cms.size} games (${withIcon} with icon) from ${HOST} partner ${PARTNER}.`
  );
  if (cms.size === 0) {
    throw new Error('getGames returned no CreedRoomz games. Is curl installed and go-cms reachable?');
  }

  await withTenantClient({ tenantId: null, bypassRls: true }, async (client) => {
    const provQ = await client.query<{ id: string; tenant_id: string }>(
      TENANT
        ? `SELECT id, tenant_id FROM external_game_providers WHERE slug = 'creedroomz' AND tenant_id = $1`
        : `SELECT id, tenant_id FROM external_game_providers WHERE slug = 'creedroomz'`,
      TENANT ? [TENANT] : []
    );
    if (provQ.rows.length === 0) throw new Error("no 'creedroomz' provider row found.");

    for (const prov of provQ.rows) {
      const ourQ = await client.query<{ game_id: string }>(
        `SELECT game_id FROM external_game_provider_games WHERE provider_id = $1`,
        [prov.id]
      );
      const our = new Set(ourQ.rows.map((r) => r.game_id));

      const toAdd = [...cms.keys()].filter((id) => !our.has(id));
      const toRemove = [...our].filter((id) => !cms.has(id));
      const matched = [...our].filter((id) => cms.has(id));

      console.log(`\n=== tenant ${prov.tenant_id} — creedroomz (${prov.id}) ===`);
      console.log(`  our games: ${our.size} | CMS: ${cms.size} | matched: ${matched.length}`);
      console.log(`  ADD ${toAdd.length}:`);
      for (const id of toAdd) console.log(`    + ${id}  "${cms.get(id)?.name ?? ''}"`);
      console.log(`  REMOVE ${toRemove.length}:`);
      for (const id of toRemove) console.log(`    - ${id}`);

      if (!APPLY) {
        console.log('  (dry run — no writes. Set BC_RECONCILE_APPLY=true to apply.)');
        continue;
      }

      // ADD missing CreedRoomz games (enabled, with name + thumbnail).
      let added = 0;
      for (const id of toAdd) {
        const g = cms.get(id)!;
        const r = await client.query(
          `INSERT INTO external_game_provider_games (provider_id, game_id, name, thumbnail_url, enabled)
             VALUES ($1, $2, $3, $4, true)
           ON CONFLICT (provider_id, game_id)
             DO UPDATE SET name = EXCLUDED.name, thumbnail_url = EXCLUDED.thumbnail_url, enabled = true`,
          [prov.id, id, g.name ?? id, g.icon_3 ?? null]
        );
        added += r.rowCount ?? 0;
      }
      // UPDATE name + thumbnail on matched games.
      let updated = 0;
      for (const id of matched) {
        const g = cms.get(id)!;
        const r = await client.query(
          `UPDATE external_game_provider_games
              SET name = COALESCE($3, name), thumbnail_url = COALESCE($4, thumbnail_url)
            WHERE provider_id = $1 AND game_id = $2
              AND (name IS DISTINCT FROM $3 OR thumbnail_url IS DISTINCT FROM $4)`,
          [prov.id, id, g.name ?? null, g.icon_3 ?? null]
        );
        updated += r.rowCount ?? 0;
      }
      // REMOVE phantom games (scoped to THIS creedroomz provider only).
      let removed = 0;
      if (toRemove.length) {
        const r = await client.query(
          `DELETE FROM external_game_provider_games WHERE provider_id = $1 AND game_id = ANY($2)`,
          [prov.id, toRemove]
        );
        removed = r.rowCount ?? 0;
      }

      const finalQ = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM external_game_provider_games WHERE provider_id = $1 AND enabled = true`,
        [prov.id]
      );
      console.log(`  APPLIED: +${added} added, ${updated} updated, -${removed} removed -> ${finalQ.rows[0].n} enabled.`);
    }
  });
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('reconcile-creedroomz failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
