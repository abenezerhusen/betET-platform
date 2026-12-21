/**
 * SportMonks Football API (v3) READ-ONLY client — trial evaluation only.
 *
 * - Auth: `api_token` query parameter (SportMonks' documented scheme).
 * - Includes: semicolon-separated (`include=scores;participants;state`).
 * - The token is NEVER placed in a thrown error message or log line (the URL is
 *   redacted) so it can't leak via error reporting.
 * - Every call is time-boxed with AbortController; failures throw a tidy Error.
 *
 * It performs NO writes and is invoked only by the admin trial routes — never by
 * a background worker — so it cannot affect the live sportsbook.
 */

import { logger } from '../../../infrastructure/logger';
import type {
  SmFixture,
  SmLeagueRow,
  SmResponse,
} from './sportmonks.types';

export interface SportmonksClientOptions {
  baseUrl: string;
  apiToken: string;
  timeoutMs?: number;
}

export class SportmonksAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SportmonksAccessError';
  }
}

export class SportmonksClient {
  private readonly baseUrl: string;
  private readonly apiToken: string;
  private readonly timeoutMs: number;

  constructor(opts: SportmonksClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.apiToken = opts.apiToken;
    this.timeoutMs = opts.timeoutMs ?? 20000;
  }

  /** Redact the token from any string (used in error messages / logs). */
  private redact(s: string): string {
    if (!this.apiToken) return s;
    return s.split(this.apiToken).join('***');
  }

  private async get<T>(
    path: string,
    params: Record<string, string | number | undefined> = {}
  ): Promise<SmResponse<T>> {
    const url = new URL(`${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && `${v}` !== '') url.searchParams.set(k, String(v));
    }
    url.searchParams.set('api_token', this.apiToken);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`SportMonks request failed: ${this.redact(msg)}`);
    } finally {
      clearTimeout(timer);
    }

    const text = await res.text();
    let json: SmResponse<T>;
    try {
      json = JSON.parse(text) as SmResponse<T>;
    } catch {
      throw new Error(
        `SportMonks returned non-JSON (HTTP ${res.status}): ${this.redact(text).slice(0, 200)}`
      );
    }

    if (res.status === 401 || res.status === 403) {
      throw new SportmonksAccessError(
        json.message ? this.redact(json.message) : `SportMonks auth failed (HTTP ${res.status})`
      );
    }
    if (!res.ok) {
      throw new Error(
        `SportMonks HTTP ${res.status}: ${this.redact(json.message ?? text).slice(0, 200)}`
      );
    }
    return json;
  }

  /**
   * Lightweight connectivity + subscription probe. Returns the plan info the
   * leagues endpoint echoes in `subscription` so the admin can see exactly what
   * the trial token unlocks (plan, add-ons).
   */
  async testConnection(): Promise<{
    ok: boolean;
    leaguesVisible: number;
    subscription: unknown;
  }> {
    const r = await this.get<SmLeagueRow[]>('/leagues', { per_page: 1 });
    return {
      ok: true,
      leaguesVisible: Array.isArray(r.data) ? r.data.length : 0,
      subscription: r.subscription ?? null,
    };
  }

  /** List leagues visible to this subscription (coverage check). */
  async listLeagues(opts: { search?: string; perPage?: number } = {}): Promise<SmLeagueRow[]> {
    const path = opts.search ? `/leagues/search/${encodeURIComponent(opts.search)}` : '/leagues';
    const r = await this.get<SmLeagueRow[]>(path, { per_page: opts.perPage ?? 100 });
    return Array.isArray(r.data) ? r.data : [];
  }

  /**
   * All leagues visible to the subscription, each with its country (paginated).
   * Used to build a leagueId → "Country - League" display-name map.
   */
  async getLeaguesWithCountry(
    maxPages = 30
  ): Promise<Array<{ id: number; name?: string; country?: { name?: string } }>> {
    const out: Array<{ id: number; name?: string; country?: { name?: string } }> = [];
    for (let page = 1; page <= maxPages; page += 1) {
      const r = await this.get<Array<{ id: number; name?: string; country?: { name?: string } }>>(
        '/leagues',
        { include: 'country', per_page: 100, page }
      );
      const rows = Array.isArray(r.data) ? r.data : [];
      out.push(...rows);
      if (!r.pagination?.has_more || rows.length === 0) break;
    }
    return out;
  }

  /**
   * Fixtures for a calendar date (YYYY-MM-DD) with the given includes. When
   * `allPages` is set, every page is walked (so dense days aren't truncated at
   * one page) up to `maxPages`.
   */
  async getFixturesByDate(
    date: string,
    opts: {
      include?: string;
      perPage?: number;
      leagueIds?: string;
      allPages?: boolean;
      maxPages?: number;
    } = {}
  ): Promise<SmFixture[]> {
    const baseParams: Record<string, string | number | undefined> = {
      include: opts.include,
      per_page: opts.perPage ?? 50,
    };
    if (opts.leagueIds) baseParams.filters = `fixtureLeagues:${opts.leagueIds}`;
    if (!opts.allPages) {
      const r = await this.get<SmFixture[]>(`/fixtures/date/${date}`, baseParams);
      return Array.isArray(r.data) ? r.data : [];
    }
    const out: SmFixture[] = [];
    const maxPages = opts.maxPages ?? 15;
    for (let page = 1; page <= maxPages; page += 1) {
      const r = await this.get<SmFixture[]>(`/fixtures/date/${date}`, { ...baseParams, page });
      const rows = Array.isArray(r.data) ? r.data : [];
      out.push(...rows);
      if (!r.pagination?.has_more || rows.length === 0) break;
    }
    return out;
  }

  /** One fixture with the given includes. Returns null when not found. */
  async getFixture(id: number | string, include: string): Promise<SmFixture | null> {
    const r = await this.get<SmFixture>(`/fixtures/${id}`, { include });
    return (r.data as SmFixture) ?? null;
  }

  /**
   * Pre-match odds rows for a fixture, filtered to the markets we map (keeps the
   * payload tiny — ~350 rows vs ~3000 — and single-page). Requires the Odds
   * add-on. All bookmakers for those markets are returned so the normalizer can
   * pick the richest board.
   */
  async getPrematchOdds(fixtureId: number | string): Promise<unknown[]> {
    const r = await this.get<unknown[]>(`/odds/pre-match/fixtures/${fixtureId}`, {
      per_page: 1000,
      filters: 'markets:1,2,6,10,14,80,81,86,104',
    });
    return Array.isArray(r.data) ? r.data : [];
  }

  /**
   * Best-effort pre-match odds probe. Odds require the Odds add-on; on a plan
   * without it SportMonks returns an empty `data` with an access `message`,
   * which we surface rather than treating as an error.
   */
  async getPrematchOddsStatus(
    fixtureId: number | string
  ): Promise<{ available: boolean; count: number; message: string | null }> {
    try {
      const r = await this.get<unknown[]>(`/odds/pre-match/fixtures/${fixtureId}`, { per_page: 5 });
      const count = Array.isArray(r.data) ? r.data.length : 0;
      return { available: count > 0, count, message: r.message ?? null };
    } catch (err) {
      if (err instanceof SportmonksAccessError) {
        return { available: false, count: 0, message: err.message };
      }
      logger.warn({ err }, 'sportmonks: odds probe failed');
      return { available: false, count: 0, message: err instanceof Error ? err.message : 'error' };
    }
  }
}
