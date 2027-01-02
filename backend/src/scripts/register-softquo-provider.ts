/**
 * Register (or update) the Golden Race / Spinmatic (SoftQuo) wallet provider.
 *
 * Creates/updates one `external_game_providers` row (kind 'softquo') with the
 * SoftQuo Private Key SEALED into encrypted_secret, and enables the Golden Race
 * (10100) + Spinmatic (1000) gameIds so they can launch. Safe to re-run
 * (idempotent upsert by site_id); never prints the private key.
 *
 * Run ON THE SERVER, in the backend dir, passing the key WITHOUT leaking it to
 * shell history (read -rs keeps it off the screen and out of history):
 *
 *   read -rsp "SoftQuo Private Key: " SOFTQUO_PRIVATE_KEY && export SOFTQUO_PRIVATE_KEY && echo
 *   npx tsx src/scripts/register-softquo-provider.ts
 *   unset SOFTQUO_PRIVATE_KEY
 *
 * Env:
 *   SOFTQUO_PRIVATE_KEY   (required) the SoftQuo signing Private Key
 *   SOFTQUO_SITE_ID       (default 304663)
 *   SOFTQUO_PUBLIC_KEY    (default YOF9MK851C074XJ)
 *   SOFTQUO_LAUNCHER_URL  (default staging launcher)
 *   SOFTQUO_API_URL       (default staging api v3)
 *   SOFTQUO_GROUP         (default master)
 *   SOFTQUO_PROVIDER_NAME (default "Golden Race")
 *   SOFTQUO_TENANT_SLUG   (default "default")
 *   SOFTQUO_SANDBOX       ("true" to mark sandbox; default false)
 */
import { withTenantClient } from '../infrastructure/db/tenant-client';
import { sealSoftquoSecrets, openSoftquoSecrets } from '../modules/games/softquo/softquo.config';

const PRIVATE_KEY = (process.env.SOFTQUO_PRIVATE_KEY ?? '').trim();
const SITE_ID = Number(process.env.SOFTQUO_SITE_ID ?? '304663');
const PUBLIC_KEY = (process.env.SOFTQUO_PUBLIC_KEY ?? 'YOF9MK851C074XJ').trim();
const LAUNCHER_URL = (
  process.env.SOFTQUO_LAUNCHER_URL ?? 'https://1birrbet-int-lobby.staging-hub.softquo.io/Launcher'
).trim();
const API_URL = (
  process.env.SOFTQUO_API_URL ?? 'https://1birrbet-int-api.staging-hub.softquo.io/api/v3'
).trim();
const GROUP = (process.env.SOFTQUO_GROUP ?? 'master').trim();
const PROVIDER_NAME = (process.env.SOFTQUO_PROVIDER_NAME ?? 'Golden Race').trim();
const TENANT_SLUG = (process.env.SOFTQUO_TENANT_SLUG ?? 'default').trim();
const SANDBOX = process.env.SOFTQUO_SANDBOX === 'true';
const SLUG = 'golden-race-softquo';

const GAMES: Array<{ id: string; name: string }> = [
  { id: '10100', name: 'Golden Race' },
  { id: '1000', name: 'Spinmatic' },
];

function mask(s: string): string {
  if (!s) return '(empty)';
  return `${'•'.repeat(Math.max(0, s.length - 4))}${s.slice(-4)}`;
}

async function main(): Promise<void> {
  if (!PRIVATE_KEY) {
    throw new Error('SOFTQUO_PRIVATE_KEY is required (see the header of this script)');
  }
  if (!Number.isFinite(SITE_ID)) throw new Error('SOFTQUO_SITE_ID must be a number');

  const config = {
    kind: 'softquo',
    site_id: SITE_ID,
    public_key: PUBLIC_KEY,
    launcher_url: LAUNCHER_URL,
    api_url: API_URL,
    group: GROUP,
  };
  const sealed = sealSoftquoSecrets({ private_key: PRIVATE_KEY });

  const summary = await withTenantClient({ tenantId: null, bypassRls: true }, async (client) => {
    const tq = await client.query<{ id: string }>(
      `SELECT id FROM tenants WHERE slug = $1 LIMIT 1`,
      [TENANT_SLUG]
    );
    if (!tq.rows[0]) {
      const any = await client.query<{ id: string; slug: string }>(
        `SELECT id, slug FROM tenants ORDER BY created_at ASC LIMIT 1`
      );
      throw new Error(
        `Tenant slug "${TENANT_SLUG}" not found. Set SOFTQUO_TENANT_SLUG (e.g. "${any.rows[0]?.slug ?? '?'}").`
      );
    }
    const tenantId = tq.rows[0].id;

    const existing = await client.query<{ id: string }>(
      `SELECT id FROM external_game_providers
        WHERE config->>'kind'='softquo' AND config->>'site_id'=$1 LIMIT 1`,
      [String(SITE_ID)]
    );

    let providerId: string;
    let created: boolean;
    if (existing.rows[0]) {
      providerId = existing.rows[0].id;
      created = false;
      await client.query(
        `UPDATE external_game_providers
            SET name=$2, status='Active', sandbox=$3, encrypted_secret=$4,
                config=$5::jsonb, updated_at=now()
          WHERE id=$1`,
        [providerId, PROVIDER_NAME, SANDBOX, sealed, JSON.stringify(config)]
      );
    } else {
      const ins = await client.query<{ id: string }>(
        `INSERT INTO external_game_providers
           (tenant_id, name, slug, base_url, auth_method, encrypted_secret, sandbox, status, config)
         VALUES ($1,$2,$3,$4,'none',$5,$6,'Active',$7::jsonb)
         RETURNING id`,
        [tenantId, PROVIDER_NAME, SLUG, API_URL, sealed, SANDBOX, JSON.stringify(config)]
      );
      providerId = ins.rows[0].id;
      created = true;
    }

    // Enable the gameIds so they can launch / appear in the lobby.
    for (const g of GAMES) {
      await client.query(
        `INSERT INTO external_game_provider_games (provider_id, game_id, name, enabled)
         VALUES ($1,$2,$3,true)
         ON CONFLICT DO NOTHING`,
        [providerId, g.id, g.name]
      );
    }

    // Verify the sealed key opens back to the same value (sanity, not printed).
    const roundTripOk = openSoftquoSecrets(sealed).private_key === PRIVATE_KEY;

    return { providerId, created, tenantId, roundTripOk };
  });

  // eslint-disable-next-line no-console
  console.log(
    JSON.stringify(
      {
        ok: true,
        action: summary.created ? 'created' : 'updated',
        provider_id: summary.providerId,
        tenant_id: summary.tenantId,
        site_id: SITE_ID,
        public_key: PUBLIC_KEY,
        launcher_url: LAUNCHER_URL,
        group: GROUP,
        sandbox: SANDBOX,
        private_key: mask(PRIVATE_KEY),
        seal_round_trip_ok: summary.roundTripOk,
        games_enabled: GAMES.map((g) => g.id),
        wallet_url: 'https://api.1birr.bet/hooks/softquo',
      },
      null,
      2
    )
  );
  if (!summary.roundTripOk) {
    // eslint-disable-next-line no-console
    console.error('WARNING: sealed key did NOT round-trip — ENCRYPTION_KEY mismatch?');
    process.exitCode = 1;
  }
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('register-softquo-provider failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
