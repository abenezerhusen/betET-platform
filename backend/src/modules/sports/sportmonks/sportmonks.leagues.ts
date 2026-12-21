/**
 * Build a SportMonks leagueId → "Country - League" display-name map, so trial
 * fixtures carry canonical names (e.g. "England - Premier League") that line up
 * with the user panel's Top-League shortcuts instead of bare, ambiguous names
 * ("Premier League" shared by many countries).
 */

import type { SportmonksClient } from './sportmonks.client';

export type LeagueNameMap = Map<number, string>;

export async function fetchLeagueNameMap(client: SportmonksClient): Promise<LeagueNameMap> {
  const leagues = await client.getLeaguesWithCountry();
  const map: LeagueNameMap = new Map();
  for (const l of leagues) {
    const name = (l.name ?? '').trim();
    if (!name) continue;
    const country = (l.country?.name ?? '').trim();
    map.set(l.id, country ? `${country} - ${name}` : name);
  }
  return map;
}

/** Extract the SportMonks league id from our provider_sport_key tag. */
export function leagueIdFromSportKey(sportKey: string | null | undefined): number | null {
  const m = /^sportmonks:league:(\d+)$/.exec(sportKey ?? '');
  return m ? Number(m[1]) : null;
}
