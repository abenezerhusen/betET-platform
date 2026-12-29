/**
 * Fill BetConstruct game thumbnails from the getGames endpoint on our
 * provisioned CMS hostname (https://go-cms.1birr.bet/casino/getGames). Unlike
 * the public www.cmsbetconstruct.com endpoint, go-cms serves our FULL catalogue
 * — including CreedRoomz (live casino: provider codes VIVC + VGS) — so every
 * provider's games get images from here. (go-cms is CNAME'd to BetConstruct's
 * CMS and secured with the Let's Encrypt cert we provided; it went live
 * 2026-12-30.)
 *
 * It maps each game's `extearnal_game_id` (our launch id) to its `icon_3`
 * thumbnail URL and UPDATEs ONLY already-registered games (never inserts or
 * enables anything).
 *
 * The endpoint caps every response at 100 rows and ignores pagination params,
 * so we union provider + provider×category slices to pull the full catalogue.
 * Cloudflare blocks Node's fetch (TLS fingerprint), so we shell out to `curl`.
 *
 *   npx tsx src/scripts/seed-betconstruct-thumbnails-public.ts
 *
 * Env (optional):
 *   BC_THUMB_HOST        getGames host base (default https://go-cms.1birr.bet).
 *                        Set to https://www.cmsbetconstruct.com for the public
 *                        endpoint (slots only, no CreedRoomz).
 *   BC_THUMB_PARTNER_ID  partner_id to query (default 18779560 — production)
 *   BC_THUMB_PROVIDERS   provider codes, comma list
 *                        (default PPG,PCG,OPS,VIVC,VGS,KVG,POP,CLC —
 *                         PPG=POPOK, PCG=Pascal, OPS=Kiss, VIVC+VGS=CreedRoomz,
 *                         KVG=Kiss Virtual, POP/CLC=misc)
 *   BC_UPDATE_NAMES=true also refresh each game's name from the API
 *   BC_THUMB_DRYRUN=true report only, write nothing
 */
import { execFileSync } from 'node:child_process';
import { withTenantClient } from '../infrastructure/db/tenant-client';

const HOST = (process.env.BC_THUMB_HOST ?? 'https://go-cms.1birr.bet').trim().replace(/\/+$/, '');
const PARTNER = (process.env.BC_THUMB_PARTNER_ID ?? '18779560').trim();
const PROVIDERS = (process.env.BC_THUMB_PROVIDERS ?? 'PPG,PCG,OPS,VIVC,VGS,KVG,POP,CLC')
  .split(',').map((s) => s.trim()).filter(Boolean);
const UPDATE_NAMES = process.env.BC_UPDATE_NAMES === 'true';
const DRY = process.env.BC_THUMB_DRYRUN === 'true';
const BASE = `${HOST}/casino/getGames?partner_id=${PARTNER}`;

interface ApiGame {
  extearnal_game_id?: string | number;
  name?: string;
  icon_3?: string;
  categories?: (string | number)[];
}

function curlJson(url: string): { games?: ApiGame[]; total_count?: number; status?: string } {
  try {
    // execFileSync: the URL is a single arg, so no shell interprets the '&'.
    const out = execFileSync('curl', ['-s', '--max-time', '30', url], {
      maxBuffer: 1e8,
    }).toString();
    return JSON.parse(out);
  } catch {
    return { games: [] };
  }
}

async function main(): Promise<void> {
  const games = new Map<string, ApiGame>();
  const add = (gs?: ApiGame[]): void => {
    for (const g of gs ?? []) {
      const id = String(g.extearnal_game_id ?? '');
      if (id && id !== 'undefined' && !games.has(id)) games.set(id, g);
    }
  };

  // Pass 1: per provider — collect games and the universe of category ids.
  const globalCats = new Set<string>();
  const provTotal: Record<string, number> = {};
  for (const p of PROVIDERS) {
    const d = curlJson(`${BASE}&provider=${p}`);
    add(d.games);
    provTotal[p] = d.total_count ?? d.games?.length ?? 0;
    for (const g of d.games ?? []) for (const c of g.categories ?? []) globalCats.add(String(c));
  }
  if (games.size === 0) {
    throw new Error(
      'getGames returned nothing. Is `curl` installed on this host, and the endpoint reachable? ' +
        'Node fetch does not work here (Cloudflare TLS block) — curl is required.'
    );
  }

  // Pass 2: provider × category to break the 100-row cap on big providers.
  for (const p of PROVIDERS) {
    if ((provTotal[p] ?? 0) > 100) {
      for (const c of globalCats) add(curlJson(`${BASE}&provider=${p}&category=${c}`).games);
    }
  }

  const withIcon = [...games.values()].filter((g) => g.icon_3).length;
  console.log(
    `Fetched ${games.size} games from getGames (partner ${PARTNER}); ${withIcon} have an icon.`
  );

  // Update only already-registered games.
  const stats = await withTenantClient({ tenantId: null, bypassRls: true }, async (client) => {
    let thumbs = 0;
    let names = 0;
    let matched = 0;
    for (const [id, g] of games) {
      if (!g.icon_3) continue;
      // Does this launch id exist in our catalogue?
      const exists = await client.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM external_game_provider_games WHERE game_id = $1`,
        [id]
      );
      if (Number(exists.rows[0].n) === 0) continue;
      matched++;
      if (DRY) continue;
      const r = await client.query(
        `UPDATE external_game_provider_games
            SET thumbnail_url = $2
          WHERE game_id = $1
            AND (thumbnail_url IS NULL OR thumbnail_url = '' OR thumbnail_url <> $2)`,
        [id, g.icon_3]
      );
      thumbs += r.rowCount ?? 0;
      if (UPDATE_NAMES && g.name) {
        const rn = await client.query(
          `UPDATE external_game_provider_games
              SET name = $2 WHERE game_id = $1 AND name IS DISTINCT FROM $2`,
          [id, g.name]
        );
        names += rn.rowCount ?? 0;
      }
    }
    return { thumbs, names, matched };
  });

  console.log(
    `Matched ${stats.matched} of our games.` +
      (DRY
        ? ' (dry run — no writes)'
        : ` Updated ${stats.thumbs} thumbnail(s)` +
          (UPDATE_NAMES ? ` and ${stats.names} name(s).` : '.'))
  );
  console.log(
    `Host ${HOST} — providers queried: ${PROVIDERS.join(', ')} ` +
      '(includes CreedRoomz VIVC+VGS when using go-cms).'
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('seed-betconstruct-thumbnails-public failed:', err);
    process.exit(1);
  });
