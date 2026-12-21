/**
 * SportMonks TRIAL configuration (isolated from the live odds_api provider).
 *
 * The API token is a SECRET: it is sealed with AES-256-GCM (the same cipher as
 * external_game_providers) and stored per-tenant in the generic `settings`
 * table under the key `sportmonks.trial`. It is NEVER echoed to the frontend
 * (only a masked summary) and NEVER written to logs.
 *
 * Precedence: a per-tenant sealed token in the settings row wins; otherwise the
 * `SPORTMONKS_API_TOKEN` env value is used (handy for a quick trial without the
 * admin PUT). Base URL defaults to the Football v3 base.
 *
 * This module deliberately does NOT touch `sports_data_provider`,
 * `DATA_PROVIDER`, the background sync, or any wallet/settlement state — so the
 * existing integration keeps working exactly as before whether or not this is
 * configured.
 */

import type { PoolClient } from 'pg';
import { sealSecret, openSecret, maskSecretSummary } from '../../../infrastructure/crypto/secret-cipher';

export const SPORTMONKS_SETTINGS_KEY = 'sportmonks.trial';
export const SPORTMONKS_DEFAULT_BASE_URL = 'https://api.sportmonks.com/v3/football';

interface StoredConfig {
  enabled?: boolean;
  base_url?: string;
  /** Sealed token (AES-256-GCM). */
  api_token_sealed?: string | null;
  /** When true, the public board shows ONLY SportMonks fixtures. */
  board_only?: boolean;
}

export interface ResolvedSportmonksConfig {
  enabled: boolean;
  baseUrl: string;
  apiToken: string;
  tokenSource: 'settings' | 'env' | 'none';
}

async function readRow(client: PoolClient, tenantId: string): Promise<StoredConfig | null> {
  const r = await client.query<{ value: StoredConfig }>(
    `SELECT value FROM settings WHERE tenant_id = $1 AND key = $2 LIMIT 1`,
    [tenantId, SPORTMONKS_SETTINGS_KEY]
  );
  return r.rows[0]?.value ?? null;
}

/** Resolve the effective trial config (sealed token opened), env as fallback. */
export async function resolveSportmonksConfig(
  client: PoolClient,
  tenantId: string
): Promise<ResolvedSportmonksConfig> {
  const row = await readRow(client, tenantId);
  const envToken = (process.env.SPORTMONKS_API_TOKEN ?? '').trim();

  let apiToken = '';
  let tokenSource: ResolvedSportmonksConfig['tokenSource'] = 'none';
  if (row?.api_token_sealed) {
    try {
      apiToken = openSecret(row.api_token_sealed);
      if (apiToken) tokenSource = 'settings';
    } catch {
      apiToken = '';
    }
  }
  if (!apiToken && envToken) {
    apiToken = envToken;
    tokenSource = 'env';
  }

  return {
    // When a token comes only from env (no row yet) treat as enabled so the
    // quick-start path works; otherwise honour the stored flag.
    enabled: row ? Boolean(row.enabled) : Boolean(apiToken),
    baseUrl: (row?.base_url && row.base_url.trim()) || SPORTMONKS_DEFAULT_BASE_URL,
    apiToken,
    tokenSource,
  };
}

/** Masked, UI-safe view (never exposes the token). */
export async function presentSportmonksConfig(client: PoolClient, tenantId: string) {
  const row = await readRow(client, tenantId);
  const envToken = (process.env.SPORTMONKS_API_TOKEN ?? '').trim();
  const hasDbToken = Boolean(row?.api_token_sealed);
  return {
    configured: Boolean(row),
    enabled: row ? Boolean(row.enabled) : Boolean(envToken),
    base_url: (row?.base_url && row.base_url.trim()) || SPORTMONKS_DEFAULT_BASE_URL,
    api_token_masked: hasDbToken
      ? maskSecretSummary(row?.api_token_sealed ?? null)
      : envToken
        ? '•••••••••••• (env)'
        : null,
    has_api_token: hasDbToken || Boolean(envToken),
    api_token_source: hasDbToken ? 'settings' : envToken ? 'env' : 'none',
    board_only: Boolean(row?.board_only),
  };
}

/**
 * Is the public board restricted to SportMonks fixtures for this tenant?
 * Read on the board hot-path; a missing row/flag means "no" (unchanged board).
 */
export async function isSportmonksBoardOnly(client: PoolClient, tenantId: string): Promise<boolean> {
  const row = await readRow(client, tenantId);
  return Boolean(row?.board_only);
}

export interface SaveSportmonksInput {
  enabled?: boolean;
  baseUrl?: string;
  /** Plain token; null/undefined keeps the existing sealed token. */
  apiToken?: string | null;
  boardOnly?: boolean;
}

/** Upsert the trial config. Seals the token before persisting. */
export async function saveSportmonksConfig(
  client: PoolClient,
  tenantId: string,
  input: SaveSportmonksInput
): Promise<void> {
  const existing = (await readRow(client, tenantId)) ?? {};
  const next: StoredConfig = {
    enabled: input.enabled ?? existing.enabled ?? true,
    base_url: (input.baseUrl ?? existing.base_url ?? SPORTMONKS_DEFAULT_BASE_URL).trim(),
    api_token_sealed:
      input.apiToken && input.apiToken.trim().length > 0
        ? sealSecret(input.apiToken.trim())
        : (existing.api_token_sealed ?? null),
    board_only: input.boardOnly ?? existing.board_only ?? false,
  };
  await client.query(
    `INSERT INTO settings (tenant_id, key, value)
     VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (tenant_id, key) DO UPDATE
       SET value = EXCLUDED.value, updated_at = now()`,
    [tenantId, SPORTMONKS_SETTINGS_KEY, JSON.stringify(next)]
  );
}
