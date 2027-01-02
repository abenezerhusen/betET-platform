/**
 * Golden Race (Virtual Sports) — Single Lobby Launcher integration config.
 *
 * Golden Race ships ONE "Single Lobby Launcher" that loads and auto-tunes the
 * whole Golden Race lobby (it manages its own games + thumbnails). We must NOT
 * invent the launcher URL or auth params — they come from Golden Race. The
 * official launcher URL is supplied via env so the operator pastes the exact
 * value Golden Race provides:
 *
 *   NEXT_PUBLIC_GOLDEN_RACE_LAUNCHER_URL   (required to actually launch)
 *   NEXT_PUBLIC_GOLDEN_RACE_THUMBNAIL      (optional lobby tile image)
 *
 * Until the launcher URL is configured, the UI entry points still appear
 * (nav + listings) but the launcher shows a clear "not configured" state
 * instead of a fabricated URL.
 */

/** Stable identity used across the nav, home listings and Games page. */
export const GOLDEN_RACE = {
  id: 'golden-race',
  slug: 'golden-race',
  name: 'Golden Race',
  provider: 'Golden Race',
  /** Game category/type shown on cards (Virtual Sports). */
  type: 'virtual',
} as const;

/** `/games?play=golden-race` — the single deep-link every entry point uses. */
export const GOLDEN_RACE_PLAY_KEY = GOLDEN_RACE.slug;
export const GOLDEN_RACE_PLAY_HREF = `/games?play=${GOLDEN_RACE.slug}`;

/**
 * SoftQuo gameId for the Golden Race product (the single-lobby entry). Used to
 * match the backend SoftQuo provider's game in the external list and to launch
 * it through the seamless-wallet flow.
 */
export const GOLDEN_RACE_GAME_ID = "10100";

/** Official Single Lobby Launcher URL (empty until the operator configures it). */
export function goldenRaceLauncherUrl(): string {
  return (process.env.NEXT_PUBLIC_GOLDEN_RACE_LAUNCHER_URL ?? '').trim();
}

export function goldenRaceConfigured(): boolean {
  return goldenRaceLauncherUrl().length > 0;
}

/** Optional lobby tile image; falls back to the platform logo. */
export function goldenRaceThumbnail(): string {
  return (process.env.NEXT_PUBLIC_GOLDEN_RACE_THUMBNAIL ?? '').trim() || '/play-core-logo.png';
}
