/**
 * Pascal Games (BetConstruct RGS) — game catalogue sync (Get Games).
 *
 *   POST {CMS URL}/api/external/v1/en/partners/{partnerId}/casino/games/dump
 *   authenticated with RAuth headers (ra-user / ra-request-id / ra-signature /
 *   Referer). See spec §Get Games, §RAuth.
 *
 * This pulls the full game dump, keeps the Pascal Games provider's real-money
 * games, and upserts them into `external_game_provider_games` so they surface
 * in the user panel automatically (no frontend change). It stays dormant until
 * the CMS URL + RAuth credentials (cms_url, ra_user, rauth_private_key) are
 * configured — the wallet endpoints and launch do not depend on it.
 */
import type { PoolClient } from 'pg';
import { logger } from '../../../infrastructure/logger';
import { rauthHeaders } from './betconstruct.crypto';
import { openBcSecrets, type BcProviderConfig } from './betconstruct.config';
import type { BcProviderRow } from './betconstruct.service';

export interface BcGameModel {
  id: number;
  typeId: number;
  name: string;
  alias?: string;
  provider?: { name?: string; title?: string; icon?: string };
  rtp?: number | null;
  realPlay?: boolean;
  forFun?: boolean;
  blockedCurrencies?: string[];
  blockedCountries?: string[];
  options?: string | null;
  src?: { icon?: string; background?: string };
  webpSrc?: { icon?: string; background?: string };
}

export interface BcGamesDumpResponse {
  code: number;
  text: string;
  success: boolean;
  data: BcGameModel[];
}

export class BcCatalogueError extends Error {}

/** Fetch the raw game dump for a partner using RAuth. */
export async function fetchGamesDump(
  config: BcProviderConfig,
  raUser: string,
  privateKey: string,
  opts: { useModernSrc?: boolean; timeoutMs?: number } = {}
): Promise<BcGameModel[]> {
  if (!config.cms_url) throw new BcCatalogueError('cms_url not configured');
  const url = `${config.cms_url.replace(/\/+$/, '')}/api/external/v1/en/partners/${config.partner_id}/casino/games/dump`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20_000);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...rauthHeaders(raUser, privateKey),
      },
      body: JSON.stringify({ use_modern_src: opts.useModernSrc ?? false }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new BcCatalogueError(`Get Games failed: HTTP ${resp.status}`);
    }
    const json = (await resp.json()) as BcGamesDumpResponse;
    if (!json.success || !Array.isArray(json.data)) {
      throw new BcCatalogueError(`Get Games unexpected response (code ${json.code})`);
    }
    return json.data;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Decide which games belong to "Pascal Games". The exact provider code/title
 * is operator-specific; `config.catalogue_filter` (substring, case-insensitive)
 * narrows by provider.name/title. With no filter, all real-money games are kept.
 */
function matchesPascalGames(game: BcGameModel, filter?: string): boolean {
  if (!filter) return true;
  const f = filter.toLowerCase();
  const name = (game.provider?.name ?? '').toLowerCase();
  const title = (game.provider?.title ?? '').toLowerCase();
  return name.includes(f) || title.includes(f);
}

function thumbnailFor(config: BcProviderConfig, game: BcGameModel): string | null {
  const icon = game.webpSrc?.icon ?? game.src?.icon ?? null;
  if (!icon) return null;
  if (/^https?:\/\//i.test(icon)) return icon;
  // Image paths are relative to the CMS content host.
  const base = (config.cms_url ?? '').replace(/\/+$/, '');
  return base ? `${base}${icon.startsWith('/') ? '' : '/'}${icon}` : icon;
}

/**
 * Sync the Pascal Games catalogue into external_game_provider_games for a
 * provider. Returns {fetched, upserted}. Games are keyed by GameModel.id
 * (the value used as gameId in the launch URL).
 */
export async function syncGames(
  client: PoolClient,
  provider: BcProviderRow,
  opts: { filter?: string; enableByDefault?: boolean } = {}
): Promise<{ fetched: number; upserted: number }> {
  const secrets = openBcSecrets(provider.encrypted_secret);
  if (!provider.config.ra_user || !secrets.rauth_private_key) {
    throw new BcCatalogueError('RAuth credentials (ra_user / rauth_private_key) not configured');
  }
  const games = await fetchGamesDump(provider.config, provider.config.ra_user, secrets.rauth_private_key);
  const filter = opts.filter ?? (provider.config as { catalogue_filter?: string }).catalogue_filter;
  const keep = games.filter((g) => g.realPlay !== false && matchesPascalGames(g, filter));

  let upserted = 0;
  for (const g of keep) {
    const r = await client.query<{ id: string }>(
      `INSERT INTO external_game_provider_games
         (provider_id, game_id, name, thumbnail_url, enabled)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (provider_id, game_id)
       DO UPDATE SET name = EXCLUDED.name, thumbnail_url = EXCLUDED.thumbnail_url
       RETURNING id`,
      [provider.id, String(g.id), g.name, thumbnailFor(provider.config, g), opts.enableByDefault ?? true]
    );
    if (r.rows[0]) upserted += 1;
  }

  logger.info(
    { providerId: provider.id, fetched: games.length, kept: keep.length, upserted },
    'BetConstruct catalogue sync complete'
  );
  return { fetched: games.length, upserted };
}
